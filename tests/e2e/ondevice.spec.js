import { test, expect, MOCK, send } from './helpers.js';
import { fileURLToPath } from 'node:url';

const seraphina = fileURLToPath(new URL('./fixtures/seraphina.png', import.meta.url));

// the Models sheet: from the model picker's Local chip (decision 298 – no sidebar button any more)
// decision 361: making pictures is in the Image Studio, a sheet of its own; the models stay in On-device models › Image
const toStudio = (app) => app.click('#od-studio-open');
const toModels = (app) => app.click('#studio-models');
const studioSettings = (app) => app.evaluate(() => (document.querySelector('#studio-sheet .studio-more').open = true)); // folded by default
const closeStudio = (app) => app.evaluate(() => document.querySelector('#studio-sheet.open [data-close]')?.click());
const openOnDevice = async (app) => {
  await app.click('#model-btn');
  await app.click('#model-filters .filter-chip.local');
  await app.click('#model-local-manage');
};

// decision 292: on-device models – a stand-in phone (ModelStore), text engine (LocalLlm) and image engine (LocalDream)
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

test('on-device models: picks for this phone, a checked download, a chat with the phone model, and an image', async ({ app }) => {
  await app.addInitScript(fakes);
  await app.reload();
  await app.waitForSelector('body[data-ready="1"]');
  await openOnDevice(app);
  await expect(app.locator('#od-device')).toContainText('7.6 GB RAM · SM8750 · 80 GB free');
  await expect(app.locator('#od-picks .od-pick')).toHaveCount(3);
  await expect(app.locator('#od-picks')).toContainText('Gemma 4 E2B');
  // too big for 7.6 GB: said, not hidden
  await expect(app.locator('.od-row[data-id="gemma-4-12b"]')).toContainText('Not for this phone: needs about 15 GB of RAM');
  // download from a pick: pinned URL, size and checksum go to the phone
  await app.locator('#od-picks .od-pick', { hasText: 'Gemma 4 E2B' }).click();
  await expect(app.locator('.od-row[data-id="gemma-4-e2b"]')).toContainText('on this phone', { timeout: 5000 });
  const dl = await app.evaluate(() => globalThis.__calls.downloads[0]);
  expect(dl).toMatchObject({ id: 'gemma-4-e2b', name: 'gemma-4-e2b.litertlm', size: 2588147712, sha256: '181938105e0eefd105961417e8da75903eacda102c4fce9ce90f50b97139a63c', unzip: false });
  expect(dl.url).toBe('https://huggingface.co/litert-community/gemma-4-E2B-it-litert-lm/resolve/2e12bfd869b2962984f97a1f2a26807316d534cc/gemma-4-E2B-it.litertlm');
  // use it in this chat: the reply comes from the phone's model, in pieces
  await app.locator('.od-row[data-id="gemma-4-e2b"] .primary-btn').click();
  await app.fill('#input', 'hi there');
  await app.click('#send-btn');
  await expect(app.locator('.msg.assistant').last()).toContainText('Hello from the phone.', { timeout: 15000 });
  const chat = await app.evaluate(() => globalThis.__calls.chats[0]);
  expect(chat).toMatchObject({ name: 'gemma-4-e2b.litertlm', prompt: 'hi there', maxTokens: 8192, draft: true });
  expect(chat.key).toBeTruthy();
  // the picker: the Local chip lists it, marked LOCAL, with the way to the Models sheet
  await app.click('#model-btn');
  await app.click('#model-filters .filter-chip.local');
  await expect(app.locator('#model-filters .filter-chip.local')).toContainText('Local 1');
  await expect(app.locator('#model-list .model-item')).toHaveCount(1);
  await expect(app.locator('#model-list .model-item .badge.local')).toHaveText('LOCAL');
  await app.click('#model-local-manage');
  // its settings (⚙): a shorter chat, on the CPU, fewer top-K – the next reply runs with them
  await expect(app.locator('.od-row[data-id="gemma-4-e2b"] .od-tuned')).toContainText('8K-token chat');
  await app.locator('.od-row[data-id="gemma-4-e2b"] .od-gear').click();
  const set = app.locator('.od-row[data-id="gemma-4-e2b"] .od-set');
  await set.locator('.od-set-row', { hasText: 'Chat length' }).locator('select').selectOption('4096');
  await set.locator('.od-set-row', { hasText: 'Runs on' }).locator('select').selectOption('cpu');
  await set.locator('.sampler-f', { hasText: 'Top-K' }).locator('input').fill('20');
  await set.locator('.sampler-f', { hasText: 'Top-K' }).locator('input').press('Tab');
  await expect(app.locator('.od-row[data-id="gemma-4-e2b"] .od-tuned')).toContainText('4K-token chat · replies as the chat asks · CPU · 1 sampler set');
  await app.click('#models-sheet [data-close]');
  await app.fill('#input', 'again');
  await app.click('#send-btn');
  await expect(app.locator('.msg.assistant').last()).toContainText('Hello from the phone.', { timeout: 15000 });
  expect(await app.evaluate(() => globalThis.__calls.chats.at(-1))).toMatchObject({ maxTokens: 4096, backend: 'cpu', topK: 20 });
  // the chat's own samplers show the phone model's as what an empty field gives (decision 304)
  await app.click('#persona-name-btn');
  await app.click('#chat-samplers > summary');
  await expect(app.locator('#cs-top_k')).toHaveAttribute('placeholder', '20');
  await expect(app.locator('#cs-temperature')).toHaveAttribute('placeholder', '0.8');
  await expect(app.locator('#cs-min_p')).toHaveAttribute('placeholder', 'default'); // LiteRT has no min-P
  await app.click('#chat-sheet [data-close]');
  // the model in memory is said, and can be let go
  await openOnDevice(app);
  await expect(app.locator('#od-now')).toContainText('In memory: Gemma 4 E2B');
  await app.locator('#od-now .ghost-btn', { hasText: 'Let it go' }).click();
  await expect(app.locator('#od-now')).toContainText('No text model in memory');
  await app.click('#models-sheet [data-close]');
  // images: download a model, make one, put it in the chat
  await openOnDevice(app);
  await app.click('#models-sheet .od-tab[data-tab="image"]');
  await app.locator('.od-row[data-id="sd-anythingv5"] .od-acts .ghost-btn').click();
  await toStudio(app);
  await expect(app.locator('#od-imagine')).toBeVisible({ timeout: 5000 });
  expect(await app.evaluate(() => globalThis.__calls.downloads.at(-1))).toMatchObject({ name: 'sd-anythingv5', unzip: true });
  await app.fill('#od-prompt', 'a red fox in snow');
  await app.click('#od-generate');
  await expect(app.locator('#od-gen-status')).toContainText('seed 42');
  expect(await app.evaluate(() => globalThis.__calls.gens[0])).toMatchObject({ name: 'sd-anythingv5', prompt: 'a red fox in snow', steps: 20, width: 512, gpu: true });
  await app.click('#od-gen-out .ghost-btn');
  await expect(app.locator('.msg.assistant').last()).toContainText('a red fox in snow');
  await expect(app.locator('.msg.assistant').last().locator('.shown-images img')).toHaveCount(1);
  // 🎨 Picture this on a reply: the chat's model writes the picture, the phone draws it under that reply
  await app.fill('#input', 'tell me about a garden');
  await app.click('#send-btn');
  await expect(app.locator('.msg.assistant').last()).toContainText('Hello from the phone.', { timeout: 15000 });
  await app.locator('.msg.assistant').last().locator('.act-more').click();
  await app.click('#mm-picture');
  await expect(app.locator('.msg.assistant').last().locator('.shown-images img')).toHaveCount(1, { timeout: 15000 });
  const pic = await app.evaluate(() => globalThis.__calls.gens.at(-1));
  expect(pic).toMatchObject({ prompt: 'Hello from the phone.', name: 'sd-anythingv5' });
  expect(pic.negative).toMatch(/blurry/);
  // the credits are there
  await closeStudio(app);
  await openOnDevice(app);
  await expect(app.locator('.od-credits')).toContainText('local-dream v3 by xororz');
});

test.describe('a chat model draws with the phone (decision 298)', () => {
  test.use({ appSettings: { prefs: { tools: true } } });
  test('a cloud model calls make_image; the picture is made on the phone and shown under the reply', async ({ app, request }) => {
    await app.addInitScript(fakes);
    await app.reload();
    await app.waitForSelector('body[data-ready="1"]');
    await openOnDevice(app);
    await app.click('#models-sheet .od-tab[data-tab="image"]');
    await app.locator('.od-row[data-id="sd-anythingv5"] .od-acts .ghost-btn').click();
    await toStudio(app);
    await expect(app.locator('#od-imagine')).toBeVisible({ timeout: 5000 });
    await expect(app.locator('#od-img-tool')).toBeChecked();
    await closeStudio(app);
    await app.fill('#input', 'DOCALLS [["make_image",{"prompt":"a lighthouse at dusk, oil painting","size":384,"quality":"fast"}]]');
    await app.click('#send-btn');
    await expect(app.locator('.msg.assistant').last()).toContainText('RESULTS:', { timeout: 20000 });
    await expect(app.locator('.shown-images img').last()).toBeVisible();
    const gen = await app.evaluate(() => globalThis.__calls.gens.at(-1));
    expect(gen).toMatchObject({ name: 'sd-anythingv5', prompt: 'a lighthouse at dusk, oil painting', width: 384, steps: 12 });
    // the tool was offered to the cloud model
    const reqs = (await (await request.get(MOCK + '/__requests')).json()).filter((r) => r.messages);
    expect(reqs.at(-1).tools.map((t) => t.function.name)).toContain('make_image');
  });

  // decision 412: a chat model picks the image model and LoRAs by name; their trigger words go into the prompt
  test('a chat model picks the image model and a LoRA by name; the list is in the tool, and a model without slots is refused', async ({ app, request }) => {
    await app.addInitScript(() => {
      globalThis.__picks = [{
        name: 'nova-lora.zip', bytes: 2.4e9,
        files: ['part0.bin', 'part1.bin', 'part2.bin', 'part3.bin', 'text.bin', 'dec.bin', 'qwen_embed_q8.raw', 't5_embed_f16.raw', 'qwen_tokenizer.json', 't5_tokenizer.json'],
        sizes: ['512x512', '768x768'], loraSizes: ['768x768'],
      }];
      globalThis.__loras = [{ file: 'wuklamat.safetensors', bytes: 22e6, layers: 280, rank: 8, format: 'kohya', triggers: ['zzzwuk'] }, { file: 'other-model.safetensors', bytes: 9e6, why: 'a LoRA for another model' }];
      globalThis.__keepFiles = true;
    });
    await app.addInitScript(fakes);
    await app.addInitScript(() => (globalThis.__ramGb = 11.2));
    await app.reload();
    await app.waitForSelector('body[data-ready="1"]');
    await openOnDevice(app);
    await app.click('#models-sheet .od-tab[data-tab="image"]');
    await app.locator('.od-row[data-id="sd-anythingv5"] .od-acts .ghost-btn').click();
    await expect(app.locator('#toast')).toContainText('Anything V5 is ready'); // (or its word comes over the next one)
    await app.click('#od-own-zip');
    const form = app.locator('#od-own-form');
    await form.locator('.od-own-name').fill('Nova LoRA');
    await form.locator('.od-own-pick').click();
    await expect(app.locator('#toast')).toContainText('Nova LoRA is on this phone');
    await toStudio(app);
    await expect(app.locator('#od-imagine')).toBeVisible({ timeout: 5000 });
    await closeStudio(app);
    // the model just added is the Studio's; the chat model names it, with the LoRA
    await app.fill('#input', 'DOCALLS [["make_image",{"prompt":"1girl, desert city","model":"nova lora","size":768,"shape":"square","loras":[{"name":"Wuklamat","weight":0.7}]}]]');
    await app.click('#send-btn');
    await expect(app.locator('.msg.assistant').last()).toContainText('Trigger words added to the prompt: zzzwuk', { timeout: 20000 });
    await expect(app.locator('.msg.assistant').last()).toContainText('LoRA wuklamat 0.7');
    expect(await app.evaluate(() => globalThis.__calls.gens.at(-1))).toMatchObject({ kind: 'animaturbo', width: 768, prompt: '1girl, desert city, zzzwuk', loras: [{ file: 'wuklamat.safetensors', strength: 0.7 }] });
    // what the chat model was told: the models on the phone and the LoRA it can use (not the one for another model)
    const reqs = (await (await request.get(MOCK + '/__requests')).json()).filter((r) => r.messages);
    const desc = reqs.at(-1).tools.find((t) => t.function.name === 'make_image').function.description;
    expect(desc).toContain('"Nova LoRA" (anime; takes LoRAs at 768×768; used when you leave model out; set to 8 steps (takes 1–32; made for 8), CFG 1, sampler euler (has dpm, euler, euler_a, er_sde, res_multistep), schedule simple (has simple, normal, sgm_uniform, karras, exponential, beta), sizes 512×512, 768×768 (size is the long side))');
    expect(desc).toMatch(/"Anything V5" \(anime; set to \d+ steps, CFG [\d.]+, sampler \w+ \(has dpm, dpm_karras, dpm_sde, euler, euler_a, lcm\), schedule (normal|karras) \(has normal, karras\), sizes 256, 384, 512\)/);
    expect(desc).toContain('LoRAs on this phone (loras, for a model that takes them): "wuklamat" (trigger words: zzzwuk).');
    expect(desc).not.toContain('other-model');
    // decision 435: the CFG, sampler and steps a chat model asks for, with a Turbo model (the Studio's were used before);
    // what it cannot take is said
    // decision 541: any step count up to 32, and a schedule
    await app.fill('#input', 'DOCALLS [["make_image",{"prompt":"a lighthouse","model":"nova lora","size":768,"cfg":2.5,"sampler":"er_sde","steps":7,"schedule":"sgm_uniform"}]]');
    await app.click('#send-btn');
    await expect(app.locator('.msg.assistant').last()).toContainText('CFG 2.5', { timeout: 20000 });
    await expect(app.locator('.msg.assistant').last()).toContainText('on the sgm_uniform schedule');
    await expect(app.locator('.msg.assistant').last()).not.toContainText('Not used as asked');
    expect(await app.evaluate(() => globalThis.__calls.gens.at(-1))).toMatchObject({ kind: 'animaturbo', cfg: 2.5, scheduler: 'er_sde', steps: 7, schedule: 'sgm_uniform' });
    await app.fill('#input', 'DOCALLS [["make_image",{"prompt":"a lighthouse","model":"nova lora","size":1024,"sampler":"dpm_karras","quality":"best"}]]');
    await app.click('#send-btn');
    await expect(app.locator('.msg.assistant').last()).toContainText('Not used as asked: quality (Nova LoRA is made for its own step counts; give steps to pick one); sampler dpm_karras (Nova LoRA has dpm, euler, euler_a, er_sde, res_multistep); size 1024 square (Nova LoRA makes square at 512×512, 768×768: 768×768 used)', { timeout: 20000 });
    expect(await app.evaluate(() => globalThis.__calls.gens.at(-1))).toMatchObject({ kind: 'animaturbo', cfg: 1, scheduler: 'euler', steps: 8, width: 768 });
    // decision 458: its engine goes up to CFG 12, and uses a negative prompt only above CFG 1 – both said
    await app.fill('#input', 'DOCALLS [["make_image",{"prompt":"a lighthouse","model":"nova lora","cfg":15,"negative":"blurry"}]]');
    await app.click('#send-btn');
    await expect(app.locator('.msg.assistant').last()).toContainText('CFG 15 (Nova LoRA goes up to 12: 12 used)', { timeout: 20000 });
    expect(await app.evaluate(() => globalThis.__calls.gens.at(-1))).toMatchObject({ kind: 'animaturbo', cfg: 12, negative: 'blurry' });
    await app.fill('#input', 'DOCALLS [["make_image",{"prompt":"a lighthouse","model":"nova lora","cfg":1,"negative":"blurry"}]]');
    await app.click('#send-btn');
    await expect(app.locator('.msg.assistant').last()).toContainText('negative (Nova LoRA uses one only with CFG above 1', { timeout: 20000 });
    // another model by a part of its name
    await app.fill('#input', 'DOCALLS [["make_image",{"prompt":"a lighthouse","model":"anything","size":512}]]');
    await app.click('#send-btn');
    await expect(app.locator('.msg.assistant').last()).toContainText('with Anything V5', { timeout: 20000 });
    expect(await app.evaluate(() => globalThis.__calls.gens.at(-1))).toMatchObject({ name: 'sd-anythingv5', prompt: 'a lighthouse' });
    // no model named: the Studio's, as before, and no LoRA unless asked
    await app.fill('#input', 'DOCALLS [["make_image",{"prompt":"a lighthouse","size":512,"shape":"square"}]]');
    await app.click('#send-btn');
    await expect(app.locator('.msg.assistant').last()).toContainText('with Nova LoRA', { timeout: 20000 });
    expect(await app.evaluate(() => globalThis.__calls.gens.at(-1))).toMatchObject({ kind: 'animaturbo', prompt: 'a lighthouse' });
    expect(await app.evaluate(() => globalThis.__calls.gens.at(-1).loras)).toBeUndefined();
    // a LoRA with a model without slots, and an unknown model: said, nothing made
    const before = await app.evaluate(() => globalThis.__calls.gens.length);
    await app.fill('#input', 'DOCALLS [["make_image",{"prompt":"x","model":"Anything V5","loras":[{"name":"wuklamat"}]}]]');
    await app.click('#send-btn');
    await expect(app.locator('.msg.assistant').last()).toContainText('Anything V5 cannot use them', { timeout: 20000 });
    await app.fill('#input', 'DOCALLS [["make_image",{"prompt":"x","model":"flux"}]]');
    await app.click('#send-btn');
    await expect(app.locator('.msg.assistant').last()).toContainText('No image model "flux" on this phone. The ones on it: "Anything V5", "Nova LoRA"', { timeout: 20000 });
    expect(await app.evaluate(() => globalThis.__calls.gens.length)).toBe(before);
  });

  // decision 325: inpainting from a chat – the start picture and a mask made from areas of it, as the brush makes one
  test('a chat model inpaints: start_from with mask_areas sends the picture and a mask of just those areas', async ({ app }) => {
    await app.addInitScript(fakes);
    await app.reload();
    await app.waitForSelector('body[data-ready="1"]');
    await app.evaluate(() => (globalThis.__bigPng = true));
    await openOnDevice(app);
    await app.click('#models-sheet .od-tab[data-tab="image"]');
    await app.locator('.od-row[data-id="sd-anythingv5"] .od-acts .ghost-btn').click();
    await toStudio(app);
    await expect(app.locator('#od-imagine')).toBeVisible({ timeout: 5000 });
    await closeStudio(app);
    await app.fill('#input', 'DOCALLS [["make_image",{"prompt":"a girl in a garden","size":512,"seed":42}]]');
    await app.click('#send-btn');
    await expect(app.locator('.msg.assistant').last()).toContainText('images/image-42.png', { timeout: 20000 });
    await app.fill('#input', 'DOCALLS [["make_image",{"prompt":"a girl in a garden, smiling","start_from":"images/image-42.png","mask_areas":[{"x":0.25,"y":0.25,"w":0.5,"h":0.5,"shape":"oval"}]}]]');
    await app.click('#send-btn');
    await expect(app.locator('.msg.assistant').last()).toContainText('of the masked part', { timeout: 20000 });
    const gen = await app.evaluate(() => globalThis.__calls.gens.at(-1));
    expect(gen.image).toBeTruthy();
    expect(gen.denoise).toBe(0.85); // a masked part is made anew unless asked otherwise
    // the mask: white in the oval's middle, black in the corners and just outside the oval
    const px = await app.evaluate(
      (b64) =>
        new Promise((res) => {
          const img = new Image();
          img.onload = () => {
            const c = document.createElement('canvas');
            c.width = img.width;
            c.height = img.height;
            const g = c.getContext('2d');
            g.drawImage(img, 0, 0);
            const at = (fx, fy) => g.getImageData(Math.floor(fx * c.width), Math.floor(fy * c.height), 1, 1).data[0];
            res({ w: c.width, mid: at(0.5, 0.5), corner: at(0.02, 0.02), offOval: at(0.27, 0.27), edge: at(0.5, 0.27) });
          };
          img.src = `data:image/png;base64,${b64}`;
        }),
      gen.mask,
    );
    expect(px).toEqual({ w: 512, mid: 255, corner: 0, offOval: 0, edge: 255 });
    // decision 542: a preview of a small part first – nothing made, the red part and the close-up area said
    const made = await app.evaluate(() => globalThis.__calls.gens.length);
    await app.fill('#input', 'DOCALLS [["make_image",{"prompt":"a girl in a garden, a red hat","start_from":"images/image-42.png","mask_areas":[{"x":0.4,"y":0.1,"w":0.15,"h":0.12}],"preview_mask":true}]]');
    await app.click('#send-btn');
    await expect(app.locator('.msg.assistant').last()).toContainText('Nothing was made', { timeout: 20000 });
    await expect(app.locator('.msg.assistant').last()).toContainText('made close up: the dashed yellow box');
    expect(await app.evaluate(() => globalThis.__calls.gens.length)).toBe(made);
    // then made: fully anew (1), close up, put back
    await app.fill('#input', 'DOCALLS [["make_image",{"prompt":"a girl in a garden, a red hat","start_from":"images/image-42.png","mask_areas":[{"x":0.4,"y":0.1,"w":0.15,"h":0.12}],"change":1}]]');
    await app.click('#send-btn');
    await expect(app.locator('.msg.assistant').last()).toContainText('made close up at', { timeout: 20000 });
    expect(await app.evaluate(() => globalThis.__calls.gens.at(-1).denoise)).toBe(1);
    // a mask file is cut at mid-grey: the fake's green picture (just under it) has no white part, so nothing is made
    const before = await app.evaluate(() => globalThis.__calls.gens.length);
    await app.fill('#input', 'DOCALLS [["make_image",{"prompt":"x","start_from":"images/image-42.png","mask":"images/image-42.png"}]]');
    await app.click('#send-btn');
    await expect(app.locator('.msg.assistant').last()).toContainText('has no white part', { timeout: 20000 });
    expect(await app.evaluate(() => globalThis.__calls.gens.length)).toBe(before);
  });

  test('scrolled up while a picture is made in a chat: the steps do not pull you back down', async ({ app }) => {
    await app.addInitScript(fakes);
    await app.reload();
    await app.waitForSelector('body[data-ready="1"]');
    await openOnDevice(app);
    await app.click('#models-sheet .od-tab[data-tab="image"]');
    await app.locator('.od-row[data-id="sd-anythingv5"] .od-acts .ghost-btn').click();
    await toStudio(app);
    await expect(app.locator('#od-imagine')).toBeVisible({ timeout: 5000 });
    await closeStudio(app);
    await app.evaluate(() => (globalThis.__slowGen = true));
    // a long message, so the chat scrolls
    const lines = Array.from({ length: 120 }, (_, i) => `line ${i + 1} of a long message`).join('\n');
    await app.fill('#input', `${lines}\nDOCALLS [["make_image",{"prompt":"a lighthouse","size":512}]]`);
    await app.click('#send-btn');
    await expect(app.locator('.msg .img-live')).toBeVisible({ timeout: 20000 });
    const box = app.locator('#messages');
    await expect.poll(() => box.evaluate((m) => m.scrollHeight - m.scrollTop - m.clientHeight)).toBeLessThan(30);
    // each step changes the picture's block where it is: the reply is not drawn again (that made scrolling stutter on
    // a phone and pulled the view back down – decision 323)
    await app.evaluate(() => (globalThis.__replyNode = [...document.querySelectorAll('.msg.assistant')].at(-1)));
    await box.hover();
    for (let k = 0; k < 6; k++) await app.mouse.wheel(0, -600);
    await expect.poll(() => box.evaluate((m) => m.scrollHeight - m.scrollTop - m.clientHeight)).toBeGreaterThan(300);
    const top = await box.evaluate((m) => m.scrollTop);
    for (let s = 2; s <= 12; s++) {
      await app.evaluate((st) => globalThis.__dreamEmit('progress', { id: globalThis.__calls.gens.at(-1).id, step: st, total: 20, preview: st % 2 ? '/9j/PREVIEWA' : '/9j/PREVIEWB' }), s);
      await app.waitForTimeout(120);
      expect(Math.abs((await box.evaluate((m) => m.scrollTop)) - top)).toBeLessThan(4);
    }
    await expect(app.locator('.msg .img-live .img-live-text')).toHaveText('Step 12 of 20');
    expect(await app.evaluate(() => globalThis.__replyNode.isConnected && globalThis.__replyNode === [...document.querySelectorAll('.msg.assistant')].at(-1))).toBe(true);
    await expect(app.locator('.msg.assistant').last()).toContainText('Making the picture…');
    await expect(app.locator('#jump-btn')).toBeVisible();
    await app.evaluate(() => globalThis.__finishGen());
    await expect(app.locator('.msg.assistant').last()).toContainText('RESULTS:', { timeout: 20000 });
    expect(Math.abs((await box.evaluate((m) => m.scrollTop)) - top)).toBeLessThan(4);
  });

  test('a finger lifted after its message was drawn again, or with another finger elsewhere, lets the chat follow the end again (decision 323 review)', async ({ app }) => {
    const lines = Array.from({ length: 120 }, (_, i) => `line ${i + 1} of a long message`).join('\n');
    await app.fill('#input', lines);
    await app.click('#send-btn');
    await expect(app.locator('.msg.assistant')).toHaveCount(1, { timeout: 20000 });
    const box = app.locator('#messages');
    await expect.poll(() => box.evaluate((m) => m.scrollHeight - m.scrollTop - m.clientHeight)).toBeLessThan(30);
    // 1: the message under the finger is drawn again while it is down; its release goes to the old, detached node
    await app.evaluate(() => {
      const m = document.querySelector('#messages');
      const node = [...m.querySelectorAll('.msg')].at(-1);
      const f = new Touch({ identifier: 1, target: node, clientX: 10, clientY: 10 });
      node.dispatchEvent(new TouchEvent('touchstart', { bubbles: true, changedTouches: [f], touches: [f], targetTouches: [f] }));
      node.replaceWith(node.cloneNode(true));
      const pad = document.createElement('div');
      pad.style.height = '800px';
      pad.className = 'test-pad';
      m.append(pad); // more at the end while the finger is down: not followed yet
      node.dispatchEvent(new TouchEvent('touchend', { bubbles: true, changedTouches: [f], touches: [], targetTouches: [] }));
    });
    await expect.poll(() => box.evaluate((m) => m.scrollHeight - m.scrollTop - m.clientHeight), { timeout: 3000 }).toBeLessThan(30);
    // 2: a second finger rests outside the chat (the composer) when the chat's finger lifts
    await app.evaluate(() => {
      const m = document.querySelector('#messages');
      const node = [...m.querySelectorAll('.msg')].at(-1);
      const a = new Touch({ identifier: 2, target: node, clientX: 10, clientY: 10 });
      const b = new Touch({ identifier: 3, target: document.querySelector('#input'), clientX: 10, clientY: 10 });
      node.dispatchEvent(new TouchEvent('touchstart', { bubbles: true, changedTouches: [a], touches: [a, b], targetTouches: [a] }));
      const pad = document.createElement('div');
      pad.style.height = '800px';
      m.append(pad);
      node.dispatchEvent(new TouchEvent('touchend', { bubbles: true, changedTouches: [a], touches: [b], targetTouches: [] }));
    });
    await expect.poll(() => box.evaluate((m) => m.scrollHeight - m.scrollTop - m.clientHeight), { timeout: 3000 }).toBeLessThan(30);
  });

  test('the picture so far and the step show while it is made, in the Image tab and in a chat; what was typed is kept (decision 314)', async ({ app }) => {
    // the model downloaded is still on the phone when the app is opened again (before the fakes: they read it)
    await app.addInitScript(() => {
      try {
        globalThis.__files0 = JSON.parse(sessionStorage.getItem('__files') || '[]');
      } catch {}
    });
    await app.addInitScript(fakes);
    await app.reload();
    await app.waitForSelector('body[data-ready="1"]');
    await openOnDevice(app);
    await app.click('#models-sheet .od-tab[data-tab="image"]');
    await app.locator('.od-row[data-id="sd-anythingv5"] .od-acts .ghost-btn').click();
    await toStudio(app);
    await expect(app.locator('#od-imagine')).toBeVisible({ timeout: 5000 });
    // the boxes: the prompt is a big box, what to leave out is a box of several lines
    expect(await app.locator('#od-negative').evaluate((n) => n.tagName)).toBe('TEXTAREA');
    expect(await app.locator('#od-prompt').evaluate((n) => n.rows)).toBeGreaterThanOrEqual(4);
    await expect(app.locator('#od-stride')).toHaveValue('q');
    // the Image tab: the picture so far, the bar and the step, where the last picture shows when it is done
    await app.evaluate(() => (globalThis.__slowGen = true));
    await app.fill('#od-prompt', 'a lighthouse on a cliff');
    await app.fill('#od-negative', 'blurry\ntext');
    await app.fill('#od-seed', '77');
    await app.click('#od-generate');
    const live = app.locator('#od-live .img-live');
    await expect(live).toBeVisible();
    await expect(live.locator('.img-live-text')).toHaveText('Step 1 of 3');
    await expect(live.locator('img')).toHaveAttribute('src', 'data:image/jpeg;base64,/9j/PREVIEW');
    // the first step being drawn, not done (decision 355 review): the bar has not moved yet
    await expect(live.locator('.img-live-bar i')).toHaveAttribute('style', /width: 0(\.0)?%/);
    await expect(app.locator('#od-gen-out')).toBeHidden();
    expect(await app.evaluate(() => globalThis.__calls.gens.at(-1))).toMatchObject({ preview: true, negative: 'blurry\ntext', seed: 77 });
    await app.evaluate(() => globalThis.__finishGen());
    await expect(app.locator('#od-gen-status')).toContainText('seed 77');
    await expect(app.locator('#od-live')).toBeHidden();
    await expect(app.locator('#od-gen-out img')).toBeVisible();
    // decision 364: the picture, opened, can be copied to the clipboard
    await app.evaluate(() => (globalThis.__ocmClip = { copyImage: async (o) => void (globalThis.__copied = o) }));
    await app.locator('#od-gen-out img').first().click();
    await expect(app.locator('#preview-copyimg')).toBeVisible();
    await app.click('#preview-copyimg');
    await expect(app.locator('#toast')).toContainText('Copied the picture');
    const copied = await app.evaluate(() => globalThis.__copied);
    expect(copied.name).toMatch(/\.(png|jpe?g)$/);
    expect(copied.base64.length).toBeGreaterThan(4);
    await app.evaluate(() => {
      delete globalThis.__ocmClip;
      document.querySelector('#preview-sheet.open [data-close]')?.click();
    });
    // what was typed is there again after the app is opened anew
    await app.waitForTimeout(900);
    await app.evaluate(async () => sessionStorage.setItem('__files', JSON.stringify((await globalThis.__ocmModelStore.list()).models)));
    await app.reload();
    await app.waitForSelector('body[data-ready="1"]');
    await closeStudio(app);
    await openOnDevice(app);
    await app.click('#models-sheet .od-tab[data-tab="image"]');
    await toStudio(app);
    await expect(app.locator('#od-imagine')).toBeVisible({ timeout: 5000 });
    await expect(app.locator('#od-prompt')).toHaveValue('a lighthouse on a cliff');
    await expect(app.locator('#od-negative')).toHaveValue('blurry\ntext');
    await expect(app.locator('#od-seed')).toHaveValue('77');
    // looks turned off: the engine is not asked for them
    await studioSettings(app);
    await app.selectOption('#od-stride', 'off');
    await closeStudio(app);
    // a chat model's picture: the same block under its reply while it is made, the picture once done; the draft's
    // seed is not used for it
    await app.evaluate(() => (globalThis.__slowGen = true));
    await app.fill('#input', 'DOCALLS [["make_image",{"prompt":"a red kite over a beach","size":384,"quality":"fast"}]]');
    await app.click('#send-btn');
    const chatLive = app.locator('.msg.assistant').last().locator('.img-live');
    await expect(chatLive).toBeVisible({ timeout: 15000 });
    await expect(chatLive.locator('.img-live-text')).toHaveText('Step 1 of 3');
    const gen = await app.evaluate(() => globalThis.__calls.gens.at(-1));
    expect(gen).toMatchObject({ prompt: 'a red kite over a beach', preview: false });
    expect(gen.seed).toBeUndefined();
    await app.evaluate(() => globalThis.__finishGen());
    await expect(app.locator('.msg.assistant').last()).toContainText('RESULTS:', { timeout: 20000 });
    await expect(app.locator('.msg.assistant').last().locator('.img-live')).toHaveCount(0);
    await expect(app.locator('.shown-images img').last()).toBeVisible();
  });

  test('Claude Code calls make_image over MCP; the picture is made on the phone and shown under its reply (decision 306)', async ({ app }) => {
    await app.addInitScript(fakes);
    await app.addInitScript((port) => {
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
    }, 21841);
    await app.reload();
    await app.waitForSelector('body[data-ready="1"]');
    await openOnDevice(app);
    await app.click('#models-sheet .od-tab[data-tab="image"]');
    await app.locator('.od-row[data-id="sd-anythingv5"] .od-acts .ghost-btn').click();
    await toStudio(app);
    await expect(app.locator('#od-imagine')).toBeVisible({ timeout: 5000 });
    await closeStudio(app);
    await app.click('#model-btn');
    await app.click('#model-filters .filter-chip:text-is("All")'); // the Models sheet was opened from the Local filter
    await app.click('#model-list .cc-model >> nth=0', { timeout: 20000 });
    await expect(app.locator('#model-name')).toContainText('Claude Code');
    await app.fill('#input', 'mcp make_image {"prompt":"a silver wolf on a rooftop, neon city, night","quality":"fast"}');
    await app.click('#send-btn');
    const reply = app.locator('.msg.assistant').last();
    // offered to Claude Code with Chronicle's other tools, and called: the phone made it
    await expect(reply).toContainText('make_image -> Made a', { timeout: 30000 });
    await expect(reply).toContainText(/tools: [^|]*make_image/);
    const gen = await app.evaluate(() => globalThis.__calls.gens.at(-1));
    expect(gen).toMatchObject({ name: 'sd-anythingv5', prompt: 'a silver wolf on a rooftop, neon city, night', steps: 12 });
    await expect(reply.locator('.shown-images img')).toHaveCount(1);
  });
});

test.describe('a phone model uses tools (decision 299)', () => {
  test.use({ appSettings: { prefs: { tools: true } } });
  test('Gemma on the phone calls list_files, gets the result, and answers from it', async ({ app }) => {
    await app.addInitScript(fakes);
    await app.reload();
    await app.waitForSelector('body[data-ready="1"]');
    await openOnDevice(app);
    await app.locator('.od-row[data-id="gemma-4-e2b"] .od-acts .ghost-btn').click();
    await expect(app.locator('.od-row[data-id="gemma-4-e2b"]')).toContainText('on this phone', { timeout: 5000 });
    await app.locator('.od-row[data-id="gemma-4-e2b"] .primary-btn').click();
    await expect(app.locator('#tools-btn')).not.toContainText('not with this model');
    // thinking (decision 300): the 🧠 chip says off for a phone model, and on is asked of the engine
    await expect(app.locator('#effort-btn')).toHaveText('🧠 off');
    await app.click('#effort-btn');
    await expect(app.locator('#choose-list .menu-item.current')).toContainText('Off');
    await app.click('#choose-list .menu-item:has(> span:text-is("On"))');
    await expect(app.locator('#effort-btn')).toHaveText('🧠 on');
    await app.fill('#input', 'LISTME please');
    await app.click('#send-btn');
    await expect(app.locator('.msg.assistant').last()).toContainText('The folder is empty.', { timeout: 15000 });
    await expect(app.locator('.msg.assistant').last()).not.toContainText('tool_call');
    const chats = await app.evaluate(() => globalThis.__calls.chats.slice(-2));
    // the first turn: the small tool list leads the instructions, nothing like the cloud guide
    expect(chats[0].system).toMatch(/^## Tools\nTo use a tool, write exactly this/);
    expect(chats[0].system).toContain('- list_files(');
    expect(chats[0].system.length).toBeLessThan(6000);
    // the second: the call as the model wrote it, then the result
    expect(chats[1].prompt).toMatch(/^<tool_response name="list_files">/);
    expect(chats.every((c) => c.thinking === true)).toBe(true);
    // the model's own words back, exactly as it wrote them (so LiteRT-LM keeps its conversation)
    expect(chats[1].history.at(-1)).toEqual({ role: 'assistant', content: 'Looking. <tool_call>{"name": "list_files", "arguments": {}}</tool_call>' });
  });
});

test('/imagine opens the Image Studio with the prompt', async ({ app }) => {
  await app.addInitScript(fakes);
  await app.reload();
  await app.waitForSelector('body[data-ready="1"]');
  await app.fill('#input', '/imagine a castle');
  await app.click('#send-btn');
  await expect(app.locator('#studio-sheet')).toHaveClass(/open/); // the Image Studio (decision 361)
  await expect(app.locator('#models-sheet')).not.toHaveClass(/open/);
  await expect(app.locator('#od-prompt')).toHaveValue('a castle');
});

// decision 383: a build made for Chronicle comes first, labelled, only on a phone it was made for with the memory it needs
for (const [what, soc, ram, first] of [
  ['an 8 Elite with 12 GB', 'SM8750', 11.5, true],
  ['an 8 Elite with 8 GB', 'SM8750', 7.6, false],
  ['an 8 Gen 3 with 12 GB', 'SM8650', 11.5, false],
]) {
  test(`Chronicle's pick in the Image list: ${what}`, async ({ app }) => {
    await app.addInitScript(([s, r]) => { globalThis.__soc = s; globalThis.__ramGb = r; }, [soc, ram]);
    await app.addInitScript(fakes);
    await app.reload();
    await app.waitForSelector('body[data-ready="1"]');
    await openOnDevice(app);
    await app.click('#models-sheet .od-tab[data-tab="image"]');
    await expect(app.locator('#od-image-list .od-row').first()).toBeVisible();
    const row = app.locator('#od-image-list .od-row[data-id="novaanime-v3-turbo-lora"]');
    if (first) {
      await expect(app.locator('#od-image-list .od-row').first()).toHaveAttribute('data-id', 'novaanime-v3-turbo-lora');
      await expect(row.locator('.od-rec-badge')).toHaveText("★ Chronicle's pick");
      await expect(row).toHaveClass(/od-rec/);
    } else {
      await expect(app.locator('#od-image-list .od-row').first()).not.toHaveAttribute('data-id', 'novaanime-v3-turbo-lora');
      await expect(app.locator('#od-image-list .od-rec-badge')).toHaveCount(0);
    }
  });
}

// decision 293: the NPU build for this chip (decision 312: Qualcomm's runtime ships in the app – nothing else to download)
test('a Snapdragon phone gets the NPU build of an image model, and images are made on the NPU', async ({ app }) => {
  await app.addInitScript(fakes);
  await app.reload();
  await app.waitForSelector('body[data-ready="1"]');
  await openOnDevice(app);
  await app.click('#models-sheet .od-tab[data-tab="image"]');
  // decision 338: which chip each one was made for – only Anima Turbo for this phone's 8 Elite
  await expect(app.locator('.od-row[data-id="anima-turbo-11"] .od-chip')).toHaveText('Made for your 8 Elite');
  await expect(app.locator('.od-row[data-id="anima-turbo-11"] .od-chip')).toHaveClass(/\bok\b/);
  await expect(app.locator('.od-row[data-id="anima-novaanime3-turbo"] .od-chip')).toHaveText('8 Gen 3 build');
  await expect(app.locator('.od-row[data-id="anima-novaanime3-turbo"] .od-chip')).toHaveAttribute('title', /not made for it/);
  await expect(app.locator('.od-row[data-id="sd-qteamix"] .od-chip')).toHaveText('8 Gen 2+ build');
  await expect(app.locator('.od-row[data-id="dit-zimage-turbo"] .od-chip')).toHaveText('Not chip-specific');
  await expect(app.locator('#od-image-list .od-chip.ok')).toHaveCount(3); // Anima Turbo, its Low memory build, NovaAnime with LoRAs (decision 382)
  await expect(app.locator('.od-row[data-id="novaanime-v3-turbo-lora"] .od-chip')).toHaveText('Made for your 8 Elite');
  await app.locator('.od-row[data-id="sd-qteamix"] .od-acts .ghost-btn').click();
  await toStudio(app);
  await expect(app.locator('#od-imagine')).toBeVisible({ timeout: 5000 });
  await toModels(app);
  const npuBtn = app.locator('.od-row[data-id="sd-qteamix"] .od-npu .ghost-btn');
  await expect(npuBtn).toContainText('NPU build 1008 MB');
  await npuBtn.click();
  await expect(app.locator('.od-row[data-id="sd-qteamix"] .od-npu')).toContainText('⚡ NPU', { timeout: 15000 });
  const dls = await app.evaluate(() => globalThis.__calls.downloads.slice(1));
  expect(dls.filter((d) => d.folder === 'qnnlibs')).toHaveLength(0);
  expect(dls.at(-1)).toMatchObject({ id: 'sd-qteamix-npu', name: 'sd-qteamix-npu', unzip: true, size: 1056615116 });
  expect(dls.at(-1).url).toMatch(/xororz\/sd-qnn\/resolve\/[0-9a-f]{40}\/QteaMix_qnn2\.28_8gen2\.zip$/);
  await toStudio(app);
  await app.fill('#od-prompt', 'a teapot');
  await app.click('#od-generate');
  await expect(app.locator('#od-gen-status')).toContainText('Made 512 × 512 on the NPU');
  expect(await app.evaluate(() => globalThis.__calls.gens[0])).toMatchObject({ kind: 'sd15', name: 'sd-qteamix', npuName: 'sd-qteamix-npu' });
  // a 512 portrait (decision 307): the NPU build has no such size, so it is said, and that picture runs without it
  await app.selectOption('#od-shape', 'portrait');
  await expect(app.locator('#od-size-note')).toContainText('384 × 512 pixels · the ⚡ NPU build has no such size');
  await app.click('#od-generate');
  await expect(app.locator('#od-gen-status')).toContainText('Made 384 × 512');
  let g = await app.evaluate(() => globalThis.__calls.gens.at(-1));
  expect(g).toMatchObject({ name: 'sd-qteamix', width: 384, height: 512, npuName: '' });
  // decision 312: with its NPU build the model also makes 768 and 1024 (the build's patches) – on the NPU
  await expect(app.locator('#od-size option')).toHaveText(['Largest (1024)', 'Larger (768)', 'Large (512)', 'Medium (384)', 'Small (256)']);
  await app.selectOption('#od-size', '768');
  await expect(app.locator('#od-size-note')).toHaveText('512 × 768 pixels');
  await app.click('#od-generate');
  await expect(app.locator('#od-gen-status')).toContainText('Made 512 × 768 on the NPU');
  g = await app.evaluate(() => globalThis.__calls.gens.at(-1));
  expect(g).toMatchObject({ name: 'sd-qteamix', width: 512, height: 768, npuName: 'sd-qteamix-npu' });
});

// decision 312 review: a download left half-way, and NPU builds an older version left on a phone it can no longer run them on
test('what came in of a paused download, and old NPU builds the phone cannot run, can be deleted', async ({ app }) => {
  // before the fakes: they read what is on the phone when they are made
  await app.addInitScript(() => {
    globalThis.__soc = 'SM8550'; // a Snapdragon 8 Gen 2: no NPU runtime in the app for it since decision 312
    globalThis.__ramGb = 12;
    globalThis.__files0 = [
      { name: 'dit-zimage-turbo', bytes: 6158115074, folder: true }, // the first of its four files
      { name: 'sd-qteamix-npu', bytes: 1056615116, folder: true },
    ];
  });
  await app.addInitScript(fakes);
  await app.reload();
  await app.waitForSelector('body[data-ready="1"]');
  await openOnDevice(app);
  await app.click('#models-sheet .od-tab[data-tab="image"]');
  const zi = app.locator('.od-row[data-id="dit-zimage-turbo"]');
  await expect(zi.locator('.od-acts')).toContainText('Resume · 2.4 GB to go');
  await expect(app.locator('#od-orphans')).toContainText('NPU builds from an earlier version (1008 MB)');
  app.on('dialog', (d) => d.accept());
  await zi.locator('.od-acts button', { hasText: 'Delete the 5.7 GB downloaded' }).click();
  await expect(zi.locator('.od-acts')).toContainText('Download 8.2 GB');
  await app.click('#od-orphans-del');
  await expect(app.locator('#od-orphans')).toBeHidden();
  expect(await app.evaluate(() => globalThis.__ocmModelStore.list().then((r) => r.models.map((f) => f.name)))).toEqual([]);
});

test('FLUX.2 Klein edits with pictures; a size of your own; several pictures from one Generate; how often the picture shows (decision 315)', async ({ app }) => {
  // what was downloaded is still on the phone when the app is opened again (before the fakes: they read it)
  await app.addInitScript(() => {
    try {
      globalThis.__files0 = JSON.parse(sessionStorage.getItem('__files') || '[]');
    } catch {}
  });
  await app.addInitScript(fakes);
  await app.addInitScript(() => {
    globalThis.__ramGb = 12;
    globalThis.__bigPng = true;
  });
  await app.reload();
  await app.waitForSelector('body[data-ready="1"]');
  await openOnDevice(app);
  await app.click('#models-sheet .od-tab[data-tab="image"]');
  const kl = app.locator('.od-row[data-id="dit-flux2-klein-4b"]');
  await kl.locator('.od-acts .ghost-btn').click();
  await expect(kl).toContainText('on this phone', { timeout: 15000 });
  await toStudio(app);
  await expect(app.locator('#od-img-model')).toHaveValue('dit-flux2-klein-4b');
  // an editing model: "Edit a picture", pictures to take from, and a change up to 1
  await expect(app.locator('#od-init-pick')).toHaveText('🖼 Edit a picture');
  await expect(app.locator('#od-refs')).toBeVisible();
  const png = (w, h) =>
    app.evaluate(
      ([w, h]) => {
        const c = document.createElement('canvas');
        c.width = w;
        c.height = h;
        c.getContext('2d').fillRect(0, 0, w, h);
        return c.toDataURL('image/png').split(',')[1];
      },
      [w, h],
    );
  const file = async (name, w, h) => ({ name, mimeType: 'image/png', buffer: Buffer.from(await png(w, h), 'base64') });
  await app.setInputFiles('#od-init-file', await file('base.png', 600, 900));
  await expect(app.locator('#od-init-box')).toBeVisible();
  await app.setInputFiles('#od-ref-file', await file('dog.png', 2000, 1000));
  await app.setInputFiles('#od-ref-file', await file('hat.png', 300, 300));
  await expect(app.locator('#od-ref-list .od-ref')).toHaveCount(2);
  await expect(app.locator('#od-ref-list .od-ref-n')).toHaveText(['2', '3']);
  await app.locator('#od-ref-list .od-ref-x').last().click();
  await expect(app.locator('#od-ref-list .od-ref')).toHaveCount(1);
  await app.locator('#od-strength').evaluate((n) => {
    n.value = '1';
    n.dispatchEvent(new Event('input'));
  });
  await expect(app.locator('#od-strength-val')).toContainText('edit');
  // a size of one's own: fitted to what the model makes (DiT: 512–2048, steps of 64)
  await app.selectOption('#od-shape', 'custom');
  await expect(app.locator('#od-custom')).toBeVisible();
  await expect(app.locator('#od-size')).toBeHidden();
  await app.fill('#od-w', '1000');
  await app.fill('#od-h', '1500');
  await app.locator('#od-h').dispatchEvent('change');
  await expect(app.locator('#od-size-note')).toContainText('1024 × 1472 pixels');
  // three pictures, seeds 7, 8, 9; the picture so far every 2 steps
  await studioSettings(app);
  await app.selectOption('#od-stride', '2');
  await app.selectOption('#od-count', '3');
  await app.fill('#od-prompt', 'the woman from picture 1 holding the dog from picture 2');
  await app.fill('#od-seed', '7');
  const before = await app.evaluate(() => globalThis.__calls.gens.length);
  await app.click('#od-generate');
  await expect(app.locator('#od-gen-status')).toContainText('3 of 3 made', { timeout: 15000 });
  const gens = await app.evaluate((n) => globalThis.__calls.gens.slice(n), before);
  expect(gens.map((g) => g.seed)).toEqual([7, 8, 9]);
  expect(gens[0]).toMatchObject({ kind: 'klein', width: 1024, height: 1472, denoise: 1, stride: 2, preview: true });
  expect(gens[0].references).toHaveLength(1);
  expect(gens[0].image).toBeTruthy();
  // the dog picture: no bigger than about a megapixel, a JPEG
  const ref = await app.evaluate(
    (b64) =>
      new Promise((res) => {
        const i = new Image();
        i.onload = () => res([i.width, i.height]);
        i.src = 'data:image/jpeg;base64,' + b64;
      }),
    gens[0].references[0],
  );
  expect(ref[0] * ref[1]).toBeLessThanOrEqual(1024 * 1024 + 2048);
  await expect(app.locator('#od-gen-status')).toContainText('took from 1 more picture');
  // all three under the one in view; another one shown when tapped
  await expect(app.locator('#od-gen-out .od-batch img')).toHaveCount(3);
  await app.locator('#od-gen-out .od-batch img').first().click();
  await expect(app.locator('#od-gen-status')).toContainText('seed 7');
  await expect(app.locator('#od-gen-out .od-keep-seed')).toContainText('7');
  // while the next of a batch is made, the ones made stay in view (315 review)
  await app.evaluate(() => (globalThis.__slowGen = true));
  await app.selectOption('#od-count', '2');
  await app.click('#od-generate');
  await expect(app.locator('#od-live .img-live')).toBeVisible();
  await app.evaluate(() => globalThis.__finishGen());
  await expect(app.locator('#od-live .img-live-text')).toContainText('Picture 2 of 2');
  await expect(app.locator('#od-gen-out img').first()).toBeVisible();
  await app.evaluate(() => globalThis.__finishGen());
  await expect(app.locator('#od-gen-status')).toContainText('2 of 2 made');
  await app.evaluate(() => (globalThis.__slowGen = false));
  // without a start picture, the pictures to take from count from 1 (as the engine counts them)
  await app.click('#od-init-clear');
  await expect(app.locator('#od-ref-list .od-ref-n')).toHaveText(['1']);
  await expect(app.locator('#od-refs-hint')).toContainText('picture 1');
  // kept: the count, how often, and a size of your own – with its boxes – when the app is opened again
  await app.selectOption('#od-shape', 'custom');
  await app.locator('#od-shape').dispatchEvent('change');
  await app.waitForTimeout(300);
  await app.evaluate(async () => sessionStorage.setItem('__files', JSON.stringify((await globalThis.__ocmModelStore.list()).models)));
  await app.reload();
  await app.waitForSelector('body[data-ready="1"]');
  await closeStudio(app);
  await openOnDevice(app);
  await app.click('#models-sheet .od-tab[data-tab="image"]');
  await toStudio(app);
  await expect(app.locator('#od-imagine')).toBeVisible({ timeout: 5000 });
  await expect(app.locator('#od-count')).toHaveValue('2');
  await expect(app.locator('#od-stride')).toHaveValue('2');
  await expect(app.locator('#od-shape')).toHaveValue('custom');
  await expect(app.locator('#od-custom')).toBeVisible();
  await expect(app.locator('#od-w')).toHaveValue('1024');
  await expect(app.locator('#od-size-note')).toContainText('1024 × 1472');
  // a model that does not edit with pictures: none sent, a change no higher than 0.95
  await toModels(app);
  const zi = app.locator('.od-row[data-id="dit-zimage-turbo"]');
  await zi.locator('.od-acts .ghost-btn').click();
  await expect(zi).toContainText('on this phone', { timeout: 15000 });
  await toStudio(app);
  await app.selectOption('#od-img-model', 'dit-zimage-turbo');
  await expect(app.locator('#od-refs')).toBeHidden();
  await expect(app.locator('#od-strength')).toHaveAttribute('max', '0.95');
  await app.selectOption('#od-count', '1');
  await app.click('#od-generate');
  await expect.poll(() => app.evaluate(() => globalThis.__calls.gens.at(-1).kind)).toBe('zimage');
  const z = await app.evaluate(() => globalThis.__calls.gens.at(-1));
  expect(z.references).toBeUndefined();
  expect(z.denoise ?? 0).toBeLessThanOrEqual(0.95); // (no start picture here since it was cleared above)
  await expect(app.locator('#od-strength')).toHaveValue('0.95');
});

// decision 312: local-dream v3's bigger models on the 8 Elite's NPU – SDXL, and Z-Image Turbo made of several files
test('SDXL and Z-Image Turbo on the NPU: downloaded, made at their sizes with their own settings, kept per model', async ({ app }) => {
  await app.addInitScript(fakes);
  await app.addInitScript(() => (globalThis.__ramGb = 12));
  await app.reload();
  await app.waitForSelector('body[data-ready="1"]');
  await openOnDevice(app);
  await app.click('#models-sheet .od-tab[data-tab="image"]');
  // listed with what they are; on this phone nothing says they do not fit
  const zi = app.locator('.od-row[data-id="dit-zimage-turbo"]');
  await expect(zi).toContainText('Z-Image Turbo');
  await expect(zi).toContainText('8.2 GB · DiT · Apache-2.0');
  await expect(app.locator('.od-row[data-id="sdxl-illustrious-dmd2"]')).toContainText('3.5 GB · SDXL');
  for (const id of ['dit-zimage-turbo', 'dit-flux2-klein-4b', 'sdxl-illustrious-dmd2']) await expect(app.locator(`.od-row[data-id="${id}"] .od-why`)).toHaveCount(0);
  // Z-Image: four files into one folder, under the names the engine expects – one download as far as the user sees
  await zi.locator('.od-acts .ghost-btn').click();
  await expect(zi).toContainText('on this phone', { timeout: 15000 });
  const parts = await app.evaluate(() => globalThis.__calls.downloads.filter((d) => d.folder === 'dit-zimage-turbo').map((d) => [d.id, d.name]));
  expect(parts).toEqual([
    ['dit-zimage-turbo:0', 'dit.safetensors'],
    ['dit-zimage-turbo:1', 'llm.gguf'],
    ['dit-zimage-turbo:2', 'vae.safetensors'],
    ['dit-zimage-turbo:3', 'tokenizer.json'],
  ]);
  // its own settings: 8 steps at 1024, no sampler or CFG to set (built in); 1024 or 768 (local-dream makes no side under 512)
  await toStudio(app);
  await expect(app.locator('#od-img-model')).toHaveValue('dit-zimage-turbo');
  await expect(app.locator('#od-steps')).toHaveValue('8');
  await expect(app.locator('#od-sampler')).toBeDisabled();
  await expect(app.locator('#od-size option')).toHaveText(['Largest (1024)', 'Larger (768)']);
  await expect(app.locator('#od-size')).toHaveValue('1024');
  await app.fill('#od-prompt', 'a red bicycle by a canal');
  await app.click('#od-generate');
  await expect(app.locator('#od-gen-status')).toContainText('Made 1024 × 1024 on the NPU');
  await expect(app.locator('#od-gen-status')).toContainText('CFG 1 · its own sampler');
  expect(await app.evaluate(() => globalThis.__calls.gens.at(-1))).toMatchObject({ kind: 'zimage', name: 'dit-zimage-turbo', npuName: '', steps: 8, width: 1024, height: 1024 });
  // SDXL (a fast DMD2 build): LCM at 8 steps and CFG 1 by default; a portrait is made at 1024 and cut
  await toModels(app);
  const xl = app.locator('.od-row[data-id="sdxl-illustrious-dmd2"]');
  await xl.locator('.od-acts .ghost-btn').click();
  await expect(xl).toContainText('on this phone', { timeout: 15000 });
  await toStudio(app);
  await app.selectOption('#od-img-model', 'sdxl-illustrious-dmd2');
  await expect(app.locator('#od-sampler')).toHaveValue('lcm');
  await expect(app.locator('#od-cfg-val')).toHaveText('1');
  await expect(app.locator('#od-size option')).toHaveText(['Largest (1024)']);
  await app.selectOption('#od-shape', 'portrait');
  await expect(app.locator('#od-size-note')).toContainText('768 × 1024 pixels · made at 1024 × 1024 and cut to this shape');
  await app.click('#od-generate');
  await expect(app.locator('#od-gen-status')).toContainText('LCM');
  expect(await app.evaluate(() => globalThis.__calls.gens.at(-1))).toMatchObject({ kind: 'sdxl', name: 'sdxl-illustrious-dmd2', scheduler: 'lcm', steps: 8, cfg: 1, width: 768, height: 1024 });
  // back to Z-Image: its own choices come back (not SDXL's)
  await app.selectOption('#od-img-model', 'dit-zimage-turbo');
  await expect(app.locator('#od-size')).toHaveValue('1024');
  await expect(app.locator('#od-steps')).toHaveValue('8');
});

// decision 316: the rest of local-dream v3's DiT models – their licences on the row, Qwen Image's five files, edits with pictures
test('more DiT models: Klein 9B, FLUX.3 Klein, Qwen Image 2.1, Krea 2 Turbo listed, downloaded and run as their own kinds', async ({ app }) => {
  await app.addInitScript(fakes);
  await app.addInitScript(() => (globalThis.__ramGb = 12));
  await app.reload();
  await app.waitForSelector('body[data-ready="1"]');
  await openOnDevice(app);
  await app.click('#models-sheet .od-tab[data-tab="image"]');
  for (const [id, name, lic] of [
    ['dit-flux2-klein-9b', 'FLUX.2 Klein 9B', 'FLUX Non-Commercial License'],
    ['dit-flux3-klein', 'FLUX.3 Image Klein', 'FLUX Kommunity License'],
    ['dit-qwen-image-21', 'Qwen Image 2.1', 'Qwen Research License'],
    ['dit-qwen-image-21-turbo', 'Qwen Image 2.1 Turbo', 'Qwen Research License'],
    ['dit-krea2-turbo', 'Krea 2 Turbo', 'Krea 2 Community License'],
  ]) {
    const row = app.locator(`.od-row[data-id="${id}"]`);
    await expect(row).toContainText(name);
    await expect(row).toContainText(`DiT · ${lic}`);
    await expect(row.locator('.od-why')).toHaveCount(0);
  }
  // Qwen Image 2.1 Turbo: five files, the vision part of its prompt reader among them
  const qw = app.locator('.od-row[data-id="dit-qwen-image-21-turbo"]');
  await qw.locator('.od-acts .ghost-btn').click();
  await expect(qw).toContainText('on this phone', { timeout: 15000 });
  const parts = await app.evaluate(() => globalThis.__calls.downloads.filter((d) => d.folder === 'dit-qwen-image-21-turbo').map((d) => d.name));
  expect(parts).toEqual(['dit.safetensors', 'llm.gguf', 'llm_vision.gguf', 'tokenizer.json', 'vae.safetensors']);
  await toStudio(app);
  await expect(app.locator('#od-img-model')).toHaveValue('dit-qwen-image-21-turbo');
  // an editing model with its own sampler and guidance
  await expect(app.locator('#od-steps')).toHaveValue('8');
  await expect(app.locator('#od-sampler')).toBeDisabled();
  await expect(app.locator('#od-cfg')).toBeDisabled();
  await expect(app.locator('#od-init-pick')).toHaveText('🖼 Edit a picture');
  await expect(app.locator('#od-refs')).toBeVisible();
  await app.fill('#od-prompt', 'a shop sign that says OPEN');
  await app.click('#od-generate');
  await expect(app.locator('#od-gen-status')).toContainText('Made 1024 × 1024 on the NPU');
  expect(await app.evaluate(() => globalThis.__calls.gens.at(-1))).toMatchObject({ kind: 'qwen21', name: 'dit-qwen-image-21-turbo', steps: 8, width: 1024, height: 1024 });
  // Krea 2 Turbo: a DiT model that does not edit with pictures; GGUF DiT under the engine's name
  await toModels(app);
  const kr = app.locator('.od-row[data-id="dit-krea2-turbo"]');
  await kr.locator('.od-acts .ghost-btn').click();
  await expect(kr).toContainText('on this phone', { timeout: 15000 });
  expect(await app.evaluate(() => globalThis.__calls.downloads.filter((d) => d.folder === 'dit-krea2-turbo').map((d) => d.name).sort())).toEqual(['dit.gguf', 'llm.gguf', 'llm_vision.gguf', 'tokenizer.json', 'vae.safetensors']);
  await toStudio(app);
  await app.selectOption('#od-img-model', 'dit-krea2-turbo');
  await expect(app.locator('#od-refs')).toBeHidden();
  await expect(app.locator('#od-sampler')).toBeDisabled();
  await app.click('#od-generate');
  await expect.poll(() => app.evaluate(() => globalThis.__calls.gens.at(-1).kind)).toBe('krea2turbo');
});

// decision 307: the Image tab's shape, CFG, 50 steps and a seed kept for a variation
test('image settings: a landscape at 50 steps and CFG 9, then the same seed again', async ({ app }) => {
  await app.addInitScript(fakes);
  await app.reload();
  await app.waitForSelector('body[data-ready="1"]');
  await openOnDevice(app);
  await app.click('#models-sheet .od-tab[data-tab="image"]');
  await app.locator('.od-row[data-id="sd-anythingv5"] .od-acts .ghost-btn').click();
  await toStudio(app);
  await expect(app.locator('#od-imagine')).toBeVisible({ timeout: 5000 });
  await expect(app.locator('#od-size-note')).toHaveText('512 × 512 pixels');
  await app.selectOption('#od-shape', 'landscape');
  await app.selectOption('#od-steps', '50');
  await app.locator('#od-cfg').fill('9');
  await app.locator('#od-cfg').dispatchEvent('change');
  await expect(app.locator('#od-cfg-val')).toHaveText('9');
  await expect(app.locator('#od-size-note')).toHaveText('512 × 384 pixels');
  await app.fill('#od-prompt', 'a harbour at dawn');
  await app.click('#od-generate');
  await expect(app.locator('#od-gen-status')).toContainText('seed 42');
  // a chat with nothing in it yet: the picture is not filed anywhere until it is added (decision 308)
  await expect(app.locator('#od-gen-status')).not.toContainText('saved in');
  const first = await app.evaluate(() => globalThis.__calls.gens.at(-1));
  expect(first).toMatchObject({ width: 512, height: 384, steps: 50, cfg: 9 });
  expect(first.seed).toBeUndefined(); // a new seed each time unless one is kept
  // keep the seed for the next picture, and add this one to the chat: then it is a file in the chat's workspace
  await app.click('#od-gen-out .od-keep-seed');
  await expect(app.locator('#od-seed')).toHaveValue('42');
  await app.click('#od-gen-out button:has-text("Add to this chat")');
  await expect(app.locator('.msg.assistant').last().locator('.shown-images img')).toHaveCount(1);
  await app.click('#files-btn');
  await expect(app.locator('#ws-list')).toContainText('image-42.png');
  await app.click('#files-sheet [data-close]');
  // opened again: shape, steps, CFG and the kept seed are as left
  await closeStudio(app);
  await openOnDevice(app);
  await app.click('#models-sheet .od-tab[data-tab="image"]');
  await toStudio(app);
  await expect(app.locator('#od-shape')).toHaveValue('landscape');
  await expect(app.locator('#od-steps')).toHaveValue('50');
  await expect(app.locator('#od-cfg')).toHaveValue('9');
  await expect(app.locator('#od-seed')).toHaveValue('42');
  // the same seed again, now in a chat with something in it: saved at once, as its own file
  await app.fill('#od-prompt', 'a harbour at dusk');
  await app.click('#od-generate');
  await expect(app.locator('#od-gen-status')).toContainText("saved in this chat's workspace as images/image-42-2.png");
  expect(await app.evaluate(() => globalThis.__calls.gens.at(-1))).toMatchObject({ prompt: 'a harbour at dusk', seed: 42, width: 512, height: 384, cfg: 9 });
  await app.click('#od-seed-clear');
  await expect(app.locator('#od-seed')).toHaveValue('');
  await closeStudio(app);
  await app.click('#files-btn');
  await expect(app.locator('#ws-list')).toContainText('image-42-2.png');
});

// decision 310: the sampler, a picture to start from (img2img), paint over what to change (inpaint), and 4× upscaling
test('image extras: Euler a, change a picture, paint what to change, and make it 4× sharper on the NPU', async ({ app }) => {
  await app.addInitScript(fakes);
  await app.addInitScript(() => (globalThis.__bigPng = true));
  await app.reload();
  await app.waitForSelector('body[data-ready="1"]');
  app.on('dialog', (d) => d.accept());
  await openOnDevice(app);
  await app.click('#models-sheet .od-tab[data-tab="image"]');
  // the two new models are in the list
  await expect(app.locator('.od-row[data-id="sd-chilloutmix"]')).toContainText('ChilloutMix');
  await expect(app.locator('.od-row[data-id="sd-cuteyukimix"]')).toContainText('CuteYukiMix');
  await app.locator('.od-row[data-id="sd-anythingv5"] .od-acts .ghost-btn').click();
  await toStudio(app);
  await expect(app.locator('#od-imagine')).toBeVisible({ timeout: 5000 });
  // Euler a: sent to the engine, said in the result, kept for next time
  await app.selectOption('#od-sampler', 'euler_a');
  await app.fill('#od-prompt', 'a fox in snow');
  await app.click('#od-generate');
  await expect(app.locator('#od-gen-status')).toContainText('Euler a · seed 42');
  expect(await app.evaluate(() => globalThis.__calls.gens.at(-1))).toMatchObject({ scheduler: 'euler_a', width: 512, height: 512 });
  expect(await app.evaluate(() => globalThis.__calls.gens.at(-1).image)).toBeUndefined();
  // decision 541: the Karras schedule – local-dream's own "_karras" sampler; with DPM++ 2M Karras it is Karras already, and fixed
  await expect(app.locator('#od-schedule option')).toHaveText(['Normal', 'Karras']);
  await expect(app.locator('#od-schedule')).toHaveValue('normal');
  await app.selectOption('#od-schedule', 'karras');
  await app.click('#od-generate');
  await expect.poll(() => app.evaluate(() => globalThis.__calls.gens.at(-1).scheduler)).toBe('euler_a_karras');
  await expect(app.locator('#od-gen-status')).toContainText('Euler a · Karras schedule · seed 42');
  await app.selectOption('#od-sampler', 'dpm_karras');
  await expect(app.locator('#od-schedule')).toHaveValue('karras');
  await expect(app.locator('#od-schedule')).toBeDisabled();
  await app.selectOption('#od-sampler', 'euler_a');
  await expect(app.locator('#od-schedule')).toBeEnabled();
  await app.selectOption('#od-schedule', 'normal');
  // ✏️ Change this: the picture becomes the start of the next one, changed by the strength set
  await app.click('#od-gen-out .od-change');
  await expect(app.locator('#od-init-box')).toBeVisible();
  await expect(app.locator('#od-init-note')).toContainText('The whole picture changes');
  await app.locator('#od-strength').fill('0.4');
  await app.locator('#od-strength').dispatchEvent('input');
  await expect(app.locator('#od-strength-val')).toHaveText('0.4');
  await app.fill('#od-prompt', 'a fox in snow, watercolour');
  await app.click('#od-generate');
  await expect(app.locator('#od-gen-status')).toContainText('changed 40% of the start picture');
  let g = await app.evaluate(() => globalThis.__calls.gens.at(-1));
  expect(g).toMatchObject({ denoise: 0.4, width: 512, height: 512 });
  expect(g.image.length).toBeGreaterThan(100);
  expect(g.mask).toBeUndefined();
  // paint over a part: only that changes – the mask is white there and black elsewhere
  await app.click('#od-mask-toggle');
  await expect(app.locator('#od-brush')).toBeVisible();
  await app.locator('#od-mask').scrollIntoViewIfNeeded();
  const box = await app.locator('#od-mask').boundingBox();
  await app.mouse.move(box.x + box.width * 0.2, box.y + box.height * 0.2);
  await app.mouse.down();
  await app.mouse.move(box.x + box.width * 0.3, box.y + box.height * 0.25, { steps: 5 });
  await app.mouse.up();
  await expect(app.locator('#od-init-note')).toContainText('Only the painted part changes');
  // decision 542: a painted part may change fully, the close-up switch is offered (on)
  await expect(app.locator('#od-strength')).toHaveAttribute('max', '1');
  await expect(app.locator('#od-mask-focus-f')).toBeVisible();
  await expect(app.locator('#od-mask-focus')).toBeChecked();
  await app.click('#od-mask-toggle');
  const maskOf = (b64) =>
    app.evaluate(
      (b64) =>
        new Promise((res) => {
          const i = new Image();
          i.onload = () => {
            const c = document.createElement('canvas');
            c.width = i.width;
            c.height = i.height;
            const x = c.getContext('2d');
            x.drawImage(i, 0, 0);
            const d = x.getImageData(0, 0, i.width, i.height).data;
            let white = 0, other = 0, x0 = i.width, x1 = -1;
            for (let p = 0; p < i.width * i.height; p++) {
              const v = d[4 * p];
              if (v === 255) {
                white++;
                x0 = Math.min(x0, p % i.width);
                x1 = Math.max(x1, p % i.width);
              } else if (v !== 0) other++;
            }
            const at = (fx, fy) => x.getImageData(Math.floor(i.width * fx), Math.floor(i.height * fy), 1, 1).data[0];
            res({ w: i.width, painted: at(0.25, 0.22), away: at(0.8, 0.8), white: white / (i.width * i.height), other, span: (x1 - x0 + 1) / i.width });
          };
          i.src = 'data:image/png;base64,' + b64;
        }),
      b64,
    );
  // a small part: made close up – the engine gets it enlarged (its mask covers much more of the picture), hard-edged
  await app.click('#od-generate');
  await expect(app.locator('#od-gen-status')).toContainText('changed 40% of the painted part (made close up at');
  g = await app.evaluate(() => globalThis.__calls.gens.at(-1));
  const near = await maskOf(g.mask);
  expect(near.w).toBe(512);
  expect(near.other).toBe(0);
  expect(near.away).toBe(0);
  expect(near.span).toBeGreaterThan(0.25);
  // close-up off: the picture at its own scale, the paint where it was (grown a little)
  await app.locator('#od-mask-focus').uncheck();
  await app.click('#od-generate');
  await expect(app.locator('#od-gen-status')).not.toContainText('made close up');
  await expect(app.locator('#od-gen-status')).toContainText('changed 40% of the painted part');
  g = await app.evaluate(() => globalThis.__calls.gens.at(-1));
  const px = await maskOf(g.mask);
  expect(px).toMatchObject({ w: 512, painted: 255, away: 0, other: 0 });
  expect(px.span).toBeLessThan(near.span / 1.4);
  await app.locator('#od-mask-focus').check();
  // the start picture's shape (decision 310 review): chosen for it, it stays when the sheet is drawn again, and the
  // saved choice is not changed by it
  await app.selectOption('#od-shape', 'portrait');
  await closeStudio(app);
  await openOnDevice(app);
  await app.click('#models-sheet .od-tab[data-tab="image"]');
  await toStudio(app);
  await expect(app.locator('#od-shape')).toHaveValue('portrait');
  const before = await app.evaluate(() => globalThis.__calls.gens.length);
  await app.click('#od-generate');
  await expect.poll(() => app.evaluate(() => globalThis.__calls.gens.length)).toBe(before + 1);
  expect(await app.evaluate(() => globalThis.__calls.gens.at(-1))).toMatchObject({ width: 384, height: 512 });
  await expect(app.locator('#od-generate')).toBeEnabled();
  // back to nothing: no start picture is sent
  await app.click('#od-init-clear');
  await expect(app.locator('#od-init-box')).toBeHidden();
  await expect(app.locator('#od-shape')).toHaveValue('square');
  await app.click('#od-generate');
  await expect(app.locator('#od-gen-status')).toContainText('Euler a · seed 42');
  expect(await app.evaluate(() => globalThis.__calls.gens.at(-1).image)).toBeUndefined();
  // 4× upscalers: offered on a Snapdragon, for drawings and photos
  await toModels(app);
  await expect(app.locator('#od-up-list .od-row')).toHaveCount(2);
  await expect(app.locator('#od-up-list .od-row[data-id="up-anime"]')).toContainText('8 MB');
  // 🔍 4× sharper on an anime model's picture: the drawings upscaler for this chip, with the NPU runtime, then the NPU
  await toStudio(app);
  await app.click('#od-gen-out .od-upscale');
  await expect(app.locator('#od-gen-status')).toContainText('Made 4× sharper: 2048 × 2048', { timeout: 15000 });
  const dls = await app.evaluate(() => globalThis.__calls.downloads);
  expect(dls.filter((d) => d.folder === 'qnnlibs')).toHaveLength(0); // the NPU runtime ships in the app (decision 312)
  const up = dls.find((d) => d.id === 'up:up-anime');
  await toModels(app);
  expect(up).toMatchObject({ name: 'up-anime-8gen2.bin', size: 8353936 });
  expect(up.url).toMatch(/xororz\/upscaler\/resolve\/8cad540f76a4061f5aa601e6f6473f4a98b53021\/realesrgan_x4plus_anime_6b\/upscaler_8gen2\.bin$/);
  expect(await app.evaluate(() => globalThis.__calls.ups.at(-1).upscaler)).toBe('up-anime-8gen2.bin');
  await toStudio(app);
  await expect(app.locator('#od-gen-out .od-upscale')).toHaveCount(0); // done once
  await expect(app.locator('#od-gen-out .od-ultrafix-btn')).toHaveCount(0); // decision 317: the fast SDXL models only
  await toModels(app);
  await expect(app.locator('#od-up-list .od-row[data-id="up-anime"]')).toContainText('on this phone');
  // added to the chat: the 4× picture, kept in the workspace as a JPEG
  await toStudio(app);
  await app.click('#od-gen-out button:has-text("Add to this chat")');
  await expect(app.locator('.msg.assistant').last()).toContainText('4× sharper');
  await app.click('#files-btn');
  await expect(app.locator('#ws-list')).toContainText('image-42-4x.jpg');
  await app.click('#files-sheet [data-close]');
  // opened again: the sampler is as left
  await closeStudio(app);
  await openOnDevice(app);
  await app.click('#models-sheet .od-tab[data-tab="image"]');
  await toStudio(app);
  await expect(app.locator('#od-sampler')).toHaveValue('euler_a');
});

// decision 317: UltraFix – local-dream's tiled img2img over a picture made 4× sharper, with its own steps kept per model
test('UltraFix: after 4× sharper on SDXL, redrawn in 1024 tiles at its full size with its own steps, kept per model', async ({ app }) => {
  await app.addInitScript(fakes);
  app.on('dialog', (d) => d.accept()); // the upscaler's download
  await app.addInitScript(() => (globalThis.__ramGb = 12));
  await app.reload();
  await app.waitForSelector('body[data-ready="1"]');
  await openOnDevice(app);
  await app.click('#models-sheet .od-tab[data-tab="image"]');
  const xl = app.locator('.od-row[data-id="sdxl-illustrious-dmd2"]');
  await xl.locator('.od-acts .ghost-btn').click();
  await expect(xl).toContainText('on this phone', { timeout: 15000 });
  await toStudio(app);
  await app.selectOption('#od-img-model', 'sdxl-illustrious-dmd2');
  await app.fill('#od-prompt', 'a fox in snow');
  await app.fill('#od-negative', 'blurry');
  await app.click('#od-generate');
  await expect(app.locator('#od-gen-status')).toContainText('Made 1024 × 1024');
  // not before it is 4× bigger
  await expect(app.locator('#od-gen-out .od-ultrafix-btn')).toHaveCount(0);
  await app.click('#od-gen-out .od-upscale');
  await expect(app.locator('#od-gen-status')).toContainText('Made 4× sharper: 2048 × 2048', { timeout: 15000 });
  await app.click('#od-gen-out .od-ultrafix-btn');
  const box = app.locator('#od-gen-out .od-ultrafix');
  await expect(box).toBeVisible();
  await expect(box).toContainText('2048 × 2048 picture in 1024 × 1024 tiles');
  // local-dream's defaults: 10 steps, 4 of them changing it, on quality words
  await expect(box.locator('.od-uf-steps')).toHaveValue('10');
  await expect(box.locator('.od-uf-change')).toHaveValue('4');
  await expect(box.locator('.od-uf-quality')).toBeChecked();
  // more than half changing it: a word of warning; the change list never offers more than the steps
  await box.locator('.od-uf-steps').selectOption('6');
  await expect(box.locator('.od-uf-change option')).toHaveCount(6); // 1–6
  await box.locator('.od-uf-change').selectOption('5');
  await expect(box.locator('.od-uf-note')).toContainText('may drift');
  await box.locator('.od-uf-steps').selectOption('12');
  await box.locator('.od-uf-change').selectOption('5');
  await expect(box.locator('.od-uf-note')).toHaveText('');
  await box.locator('.od-uf-quality').uncheck();
  await box.locator('.od-uf-run').click();
  await expect(app.locator('#od-gen-status')).toContainText('UltraFixed: 2048 × 2048');
  await expect(app.locator('#od-gen-status')).toContainText('5 of 12 steps');
  const g = await app.evaluate(() => globalThis.__calls.gens.at(-1));
  expect(g).toMatchObject({ kind: 'sdxl', name: 'sdxl-illustrious-dmd2', ultrafix: true, width: 2048, height: 2048, cfg: 1, steps: 12, prompt: 'a fox in snow', negative: 'blurry', preview: false, seed: 42 });
  expect(g.denoise).toBeCloseTo(4.5 / 12, 6);
  expect(g.image).toBeTruthy();
  // the fixed picture shows, once (no second UltraFix), as a JPEG
  await expect(app.locator('#od-gen-out > img')).toHaveAttribute('src', 'data:image/jpeg;base64,/9j/FIXED');
  await expect(app.locator('#od-gen-out .od-ultrafix-btn')).toHaveCount(0);
  // the next picture: its settings come back as left (kept for this model); with the quality words: they go instead of the prompt
  await app.click('#od-generate');
  await expect(app.locator('#od-gen-status')).toContainText('Made 1024 × 1024');
  await app.click('#od-gen-out .od-upscale');
  await expect(app.locator('#od-gen-status')).toContainText('Made 4× sharper', { timeout: 15000 });
  await app.click('#od-gen-out .od-ultrafix-btn');
  await expect(box.locator('.od-uf-steps')).toHaveValue('12');
  await expect(box.locator('.od-uf-quality')).not.toBeChecked();
  await box.locator('.od-uf-quality').check();
  await box.locator('.od-uf-run').click();
  await expect(app.locator('#od-gen-status')).toContainText('quality words');
  expect(await app.evaluate(() => globalThis.__calls.gens.at(-1).prompt)).toBe('masterpiece, best quality, 4k resolution');
});

// decision 307: a LiteRT-LM file may be given a longer chat than its own; when the phone cannot load it, the reply
// comes at the model's own length and the setting goes back
test('a longer chat for Gemma: offered up to 32K, and when it will not load, the reply comes at 8K and the setting goes back', async ({ app }) => {
  await app.addInitScript(fakes);
  await app.addInitScript(() => (globalThis.__maxTokensOk = 8192));
  await app.reload();
  await app.waitForSelector('body[data-ready="1"]');
  await openOnDevice(app);
  await app.locator('#od-picks .od-pick', { hasText: 'Gemma 4 E2B' }).click();
  await expect(app.locator('.od-row[data-id="gemma-4-e2b"]')).toContainText('on this phone', { timeout: 5000 });
  await app.locator('.od-row[data-id="gemma-4-e2b"] .od-gear').click();
  const len = app.locator('.od-row[data-id="gemma-4-e2b"] .od-set .od-set-row', { hasText: 'Chat length' });
  await expect(len.locator('option')).toHaveText(['2K tokens', '4K tokens', '8K tokens (default)', '16K tokens', '32K tokens']);
  await expect(len).toContainText('Past 8K the file may not load on this phone');
  await len.locator('select').selectOption('32768');
  await expect(app.locator('.od-row[data-id="gemma-4-e2b"] .od-tuned')).toContainText('32K-token chat');
  await app.locator('.od-row[data-id="gemma-4-e2b"] .primary-btn').click();
  await app.fill('#input', 'hello');
  await app.click('#send-btn');
  await expect(app.locator('.msg.assistant').last()).toContainText('Hello from the phone.', { timeout: 15000 });
  await expect(app.locator('.msg.assistant').last()).not.toContainText('out of memory');
  await expect(app.locator('#toast')).toContainText('would not load with a 32K-token chat on this phone – back to 8K');
  const sent = await app.evaluate(() => globalThis.__calls.chats.map((c) => c.maxTokens));
  expect(sent.slice(-2)).toEqual([32768, 8192]);
  expect(await app.evaluate(() => globalThis.__calls.chats.at(-2).ownTokens)).toBe(8192); // the GPU refusing 32K is an error, not the CPU at 32K
  // the setting went back, and 32K is not offered again; 16K still is
  await openOnDevice(app);
  await expect(app.locator('.od-row[data-id="gemma-4-e2b"] .od-tuned')).toContainText('8K-token chat');
  // its ⚙ is still open from before: 32K is not offered, and why is said, with the way to offer it again
  await expect(len.locator('option')).toHaveText(['2K tokens', '4K tokens', '8K tokens (default)', '16K tokens']);
  await expect(app.locator('.od-row[data-id="gemma-4-e2b"] .od-ctx-refused')).toContainText('32K would not load on this phone');
  await app.click('.od-row[data-id="gemma-4-e2b"] .od-ctx-again');
  await expect(len.locator('option')).toHaveCount(5);
  await expect(app.locator('.od-row[data-id="gemma-4-e2b"] .od-ctx-refused')).toHaveCount(0);
});

// decision 318: your own models – an SD 1.5 .safetensors converted on the phone with a LoRA and CLIP skip 2, a zip made
// for local-dream unpacked and known from its files, one that is not a model refused, embeddings added and deleted,
// and a folder left half made found and deleted
test('your own models: convert an SD 1.5 file with a LoRA, add a converted zip, embeddings, and leftovers deleted', async ({ app }) => {
  await app.addInitScript(() => {
    globalThis.__files0 = [{ name: 'own-left-over-1', bytes: 900 * 1024 * 1024, folder: true }];
    globalThis.__keepFiles = true;
    globalThis.__picks = [
      { name: 'meinamix.safetensors', bytes: 2 * 1024 ** 3 },
      { name: 'detail.safetensors', bytes: 144 * 1024 * 1024 },
    ];
  });
  await app.addInitScript(fakes);
  await app.reload();
  await app.waitForSelector('body[data-ready="1"]');
  await openOnDevice(app);
  await app.click('#models-sheet .od-tab[data-tab="image"]');
  await expect(app.locator('#od-own-sec')).toBeVisible();
  // a folder from a model that was never finished: named, and deleted with the rest
  await expect(app.locator('#od-orphans')).toContainText('Models of your own that were not finished (900 MB)');
  app.on('dialog', (d) => d.accept());
  await app.click('#od-orphans-del');
  await expect(app.locator('#od-orphans')).toBeHidden();
  expect(await app.evaluate(() => globalThis.__ocmModelStore.list().then((r) => r.models.map((f) => f.name)))).toEqual([]);

  // convert: name, CLIP skip 2, the model, a LoRA at 0.6
  await app.click('#od-own-convert');
  const form = app.locator('#od-own-form');
  await expect(form.locator('.od-own-go')).toBeDisabled();
  await form.locator('.od-own-name').fill('Meina Mix');
  await form.locator('.od-own-clip').selectOption('2');
  await form.locator('.od-own-pick').click();
  await expect(form.locator('.od-own-picked')).toContainText('meinamix.safetensors · 2.0 GB');
  // a second form waits for this one
  await app.click('#od-own-zip');
  await expect(app.locator('#toast')).toContainText('Finish or cancel the model being added first');
  // a LoRA taken off again: its file goes
  await app.evaluate(() => globalThis.__picks.unshift({ name: 'wrong.safetensors', bytes: 9e7 }));
  await form.locator('.od-own-lora-add').click();
  await expect(form.locator('.od-own-lora')).toContainText('wrong.safetensors');
  await form.locator('.od-own-lora button').click();
  await expect(form.locator('.od-own-lora')).toHaveCount(0);
  const f0 = await app.evaluate(() => globalThis.__calls.imports[0].folder);
  expect(await app.evaluate(() => globalThis.__calls.drops)).toEqual([{ folder: f0, as: 'lora-1.safetensors' }]);
  await form.locator('.od-own-lora-add').click();
  await expect(form.locator('.od-own-lora')).toContainText('detail.safetensors');
  await form.locator('.od-own-lora input').fill('0.6');
  await form.locator('.od-own-lora input').dispatchEvent('change');
  // a conversion that fails: why, and the form stays with its files to try again
  await app.evaluate(() => (globalThis.__failConvert = true));
  await form.locator('.od-own-go').click();
  await expect(form.locator('.od-own-status')).toContainText('It could not be converted: the conversion did not finish (exit 1)');
  await expect(form.locator('.od-own-go')).toBeEnabled();
  await expect(form.locator('.od-own-lora')).toHaveCount(1);
  await expect(app.locator('#od-orphans')).toBeHidden(); // still this form's folder, not a leftover
  await form.locator('.od-own-go').click();
  await expect(app.locator('#toast')).toContainText('Meina Mix is ready');
  await expect(form).toBeHidden();
  const conv = await app.evaluate(() => globalThis.__calls.converts[0]);
  expect(conv.folder).toMatch(/^own-meina-mix-[a-z0-9]+$/);
  expect(conv).toMatchObject({ clipSkip: 2, loras: [{ as: 'lora-2.safetensors', weight: 0.6 }] });
  expect(await app.evaluate(() => globalThis.__calls.converts.at(-1))).toEqual(conv);
  const imps = await app.evaluate(() => globalThis.__calls.imports);
  expect(imps.map((i) => [i.folder, i.as])).toEqual([[conv.folder, 'model.safetensors'], [conv.folder, 'lora-1.safetensors'], [conv.folder, 'lora-2.safetensors']]);
  const mine = app.locator(`#od-own-list .od-row[data-id="${conv.folder}"]`);
  await expect(mine).toContainText('Meina Mix');
  await expect(mine).toContainText('converted here · CLIP skip 2 · 1 LoRA (GPU/CPU)');
  // picked in the Image tab, and run as an SD 1.5 model from its folder, on the GPU/CPU
  await toStudio(app);
  await expect(app.locator('#od-img-model')).toHaveValue(conv.folder);
  await app.fill('#od-prompt', 'a cat in a garden');
  await app.click('#od-generate');
  await expect(app.locator('#od-gen-status')).toContainText('Made 512 × 512');
  expect(await app.evaluate(() => globalThis.__calls.gens.at(-1))).toMatchObject({ kind: 'sd15', name: conv.folder, npuName: '', prompt: 'a cat in a garden' });

  // a zip that is not a model: refused, and its folder deleted
  await app.evaluate(() => globalThis.__picks.push({ name: 'photos.zip', bytes: 5e6, files: ['a.jpg', 'b.jpg'] }));
  await toModels(app);
  await app.click('#od-own-zip');
  await form.locator('.od-own-name').fill('Holiday');
  await form.locator('.od-own-pick').click();
  await expect(form.locator('.od-own-status')).toContainText('This is not a model the image engine runs: it has none of the files');
  expect(await app.evaluate(() => globalThis.__ocmModelStore.list().then((r) => r.models.filter((f) => /^own-holiday/.test(f.name)).length))).toBe(0);
  // an SDXL NPU zip: known from its files, kept, and run as SDXL on the NPU at 1024
  await app.evaluate(() => globalThis.__picks.push({ name: 'waixl.zip', bytes: 5 * 1024 ** 3, files: ['SDXL', 'unet.bin', 'vae_decoder.bin', 'tokenizer.json', 'clip.mnn', 'clip_2.mnn', 'pos_emb.bin', 'token_emb.bin', 'pos_emb_2.bin', 'token_emb_2.bin'] }));
  await form.locator('.od-own-name').fill('WAI XL');
  await form.locator('.od-own-pick').click();
  await expect(app.locator('#toast')).toContainText('WAI XL is on this phone');
  const xl = app.locator('#od-own-list .od-row', { hasText: 'WAI XL' });
  await expect(xl).toContainText('Your own SDXL model, from a zip (NPU)');
  await toStudio(app);
  await app.click('#od-generate');
  await expect(app.locator('#od-gen-status')).toContainText('Made 1024 × 1024');
  const g = await app.evaluate(() => globalThis.__calls.gens.at(-1));
  expect(g).toMatchObject({ kind: 'sdxl', width: 1024, height: 1024 });
  expect(g.name).toMatch(/^own-wai-xl-/);

  // embeddings: none, one added, then deleted
  await toModels(app);
  await app.click('#od-emb-btn');
  const emb = app.locator('#od-emb');
  await expect(emb).toContainText('None yet.');
  await emb.locator('.od-emb-add').click();
  await expect(app.locator('#toast')).toContainText('write easynegative in a prompt');
  await expect(emb.locator('.od-emb-row')).toContainText('easynegative');
  await emb.locator('.od-emb-row button').click();
  await expect(emb).toContainText('None yet.');

  // kept: after a reload the sheet again lists both, and deleting one takes it and its folder away
  await app.reload();
  await app.waitForSelector('body[data-ready="1"]');
  await openOnDevice(app);
  await app.click('#models-sheet .od-tab[data-tab="image"]');
  await expect(app.locator('#od-own-list .od-row')).toHaveCount(2);
  await mine.locator('.od-acts button[aria-label="Delete"]').click();
  await expect(app.locator('#od-own-list .od-row')).toHaveCount(1);
  expect(await app.evaluate((f) => globalThis.__ocmModelStore.list().then((r) => r.models.some((x) => x.name === f)), conv.folder)).toBe(false);
});

// decision 318 review: no picture while a model converts (it would wait minutes behind it, and its Stop would end the
// conversion); Cancel ends the conversion only, and its folder goes
test('your own models: no picture while one converts, and Cancel stops the conversion and deletes its folder', async ({ app }) => {
  await app.addInitScript(() => {
    globalThis.__picks = [{ name: 'mix.safetensors', bytes: 2 * 1024 ** 3 }];
    globalThis.__holdConvert = true;
  });
  await app.addInitScript(fakes);
  await app.reload();
  await app.waitForSelector('body[data-ready="1"]');
  await openOnDevice(app);
  await app.click('#models-sheet .od-tab[data-tab="image"]');
  await app.locator('.od-row[data-id="sd-anythingv5"] .od-acts .ghost-btn').click();
  await toStudio(app);
  await expect(app.locator('#od-imagine')).toBeVisible({ timeout: 5000 });
  await toModels(app);
  await app.click('#od-own-convert');
  const form = app.locator('#od-own-form');
  await form.locator('.od-own-pick').click();
  await expect(form.locator('.od-own-go')).toBeEnabled();
  await form.locator('.od-own-go').click();
  await expect(form.locator('.od-own-status')).toContainText('Converting… unet 40%');
  const folder = await app.evaluate(() => globalThis.__calls.converts[0].folder);
  // a picture asked for now is refused with why, and nothing reaches the engine
  await toStudio(app);
  await app.selectOption('#od-img-model', 'sd-anythingv5');
  await app.fill('#od-prompt', 'a boat');
  await app.click('#od-generate');
  await expect(app.locator('#od-gen-status')).toContainText('a model is being converted on this phone – wait for it');
  expect(await app.evaluate(() => globalThis.__calls.gens.length)).toBe(0);
  // Cancel: the conversion stops, the form closes, its folder goes, and no model was added
  await toModels(app);
  await form.locator('.od-own-cancel').click();
  await expect(form).toBeHidden();
  await expect.poll(() => app.evaluate((f) => globalThis.__ocmModelStore.list().then((r) => r.models.some((x) => x.name === f)), folder)).toBe(false);
  await expect(app.locator('#od-own-list .od-row')).toHaveCount(0);
  // and pictures can be made again
  await toStudio(app);
  await app.click('#od-generate');
  await expect(app.locator('#od-gen-status')).toContainText('Made 512 × 512');
});

// decision 319: CircleStone's Anima and its fine-tunes in the list, as Turbo builds for the NPU – downloaded as one zip,
// made with the zips' own settings, with Low RAM on and the one-half switch kept per model
test('Anima from the list: downloaded, made at 1024 with Euler, 10 steps, CFG 1, its memory switches kept per model', async ({ app }) => {
  // before the fakes: they read these when they are made
  await app.addInitScript(() => {
    globalThis.__ramGb = 15.3; // a 16 GB phone: Low RAM may be switched off
    globalThis.__keepFiles = true; // the model is still on the phone after the reload below
  });
  await app.addInitScript(fakes);
  await app.reload();
  await app.waitForSelector('body[data-ready="1"]');
  await openOnDevice(app);
  await app.click('#models-sheet .od-tab[data-tab="image"]');
  const an = app.locator('.od-row[data-id="anima-base-turbo"]');
  await expect(an).toContainText('Anima · Turbo');
  await expect(an).toContainText('4.0 GB · Anima 2B · CircleStone Labs Non-Commercial License');
  await expect(app.locator('.od-row[data-id="anima-wai-turbo"]')).toContainText('WAI Anima v1 · Turbo');
  await expect(an.locator('.od-why')).toHaveCount(0);
  await an.locator('.od-acts .ghost-btn').click();
  await expect(an).toContainText('on this phone', { timeout: 15000 });
  const dl = await app.evaluate(() => globalThis.__calls.downloads.find((d) => d.id === 'anima-base-turbo'));
  expect(dl).toMatchObject({ name: 'anima-base-turbo', unzip: true, unpacked: 5734000000, size: 4290828128, sha256: 'c9e21f7bd437581502088af62cdd0eb3c15c51d317a81e60ee2207b6f664b942' });
  expect(dl.url).toBe('https://huggingface.co/xororz/anima-qnn/resolve/69016e97f681a6de9aa34e55222c2ba697b7ec8e/anima_base_v1_turbo_qnn2.28_8gen3.zip');
  // the zips' own settings
  await toStudio(app);
  await expect(app.locator('#od-img-model')).toHaveValue('anima-base-turbo');
  await expect(app.locator('#od-steps')).toHaveValue('10');
  // decision 355: a Turbo build's named counts are 12 to 6; decision 541: any from 1 to 32
  await expect(app.locator('#od-steps option')).toHaveCount(32);
  await expect(app.locator('#od-steps option[value="10"]')).toHaveText('Standard (10 steps, as it was made)');
  await expect(app.locator('#od-steps option[value="6"]')).toHaveText('Fastest (6 steps)');
  await expect(app.locator('#od-steps option[value="23"]')).toHaveText('23 steps');
  // its engine (local-dream's Anima) has no schedule to pick
  await expect(app.locator('#od-schedule-f')).toBeHidden();
  await expect(app.locator('#od-sampler')).toHaveValue('euler');
  // its engine has Euler and Euler a only: the others are not offered
  await expect(app.locator('#od-sampler option')).toHaveCount(2); // only these are in the list (decision 362)
  await expect(app.locator('#od-sampler option[value="dpm"]')).toHaveCount(0);
  await app.fill('#od-prompt', 'masterpiece, best quality, 1girl, cherry blossoms');
  await app.click('#od-generate');
  await expect(app.locator('#od-gen-status')).toContainText('Made 1024 × 1024');
  expect(await app.evaluate(() => globalThis.__calls.gens.at(-1))).toMatchObject({ kind: 'anima', name: 'anima-base-turbo', width: 1024, height: 1024, steps: 10, cfg: 1, scheduler: 'euler', lowram: true, seqDit: false });
  await app.selectOption('#od-steps', '8');
  await app.click('#od-generate');
  await expect.poll(() => app.evaluate(() => globalThis.__calls.gens.at(-1).steps)).toBe(8);
  await expect(app.locator('#od-gen-status')).toContainText('· 8 steps ·');
  // Low RAM is on; one DiT half at a time is offered under it, and kept for this model
  await toModels(app);
  const low = an.locator('.od-anima label', { hasText: 'Low RAM' }).locator('input');
  await expect(low).toBeChecked();
  await an.locator('.od-anima label', { hasText: 'One DiT half at a time' }).locator('input').check();
  await toStudio(app);
  await app.click('#od-generate');
  await expect.poll(() => app.evaluate(() => globalThis.__calls.gens.length)).toBe(3);
  expect(await app.evaluate(() => globalThis.__calls.gens.at(-1))).toMatchObject({ lowram: true, seqDit: true });
  // Low RAM off: the one-half switch goes with it
  await toModels(app);
  await an.locator('.od-anima label', { hasText: 'Low RAM' }).locator('input').uncheck();
  await expect(an.locator('.od-anima label', { hasText: 'One DiT half' })).toHaveCount(0);
  await toStudio(app);
  await app.click('#od-generate');
  await expect.poll(() => app.evaluate(() => globalThis.__calls.gens.length)).toBe(4);
  expect(await app.evaluate(() => globalThis.__calls.gens.at(-1))).toMatchObject({ lowram: false, seqDit: false });
  // Euler a is the other one it takes
  await app.selectOption('#od-sampler', 'euler_a');
  await app.click('#od-generate');
  await expect.poll(() => app.evaluate(() => globalThis.__calls.gens.length)).toBe(5);
  expect(await app.evaluate(() => globalThis.__calls.gens.at(-1).scheduler)).toBe('euler_a');
  // kept over a reload
  await app.reload();
  await app.waitForSelector('body[data-ready="1"]');
  await closeStudio(app);
  await openOnDevice(app);
  await app.click('#models-sheet .od-tab[data-tab="image"]');
  await expect(an).toContainText('on this phone', { timeout: 10000 });
  await expect(an.locator('.od-anima label', { hasText: 'Low RAM' }).locator('input')).not.toBeChecked();
});

// decision 334 (was 319 review): under 16 GB Low RAM is on by default but may be switched off; a failure then says to turn it back on
test('Anima on a 12 GB phone: Low RAM on by default, may be switched off, and a failure says to turn it back on', async ({ app }) => {
  await app.addInitScript(() => (globalThis.__files0 = [{ name: 'anima-wai-turbo', bytes: 5734000000, folder: true }]));
  await app.addInitScript(fakes);
  await app.addInitScript(() => (globalThis.__ramGb = 11.2));
  await app.reload();
  await app.waitForSelector('body[data-ready="1"]');
  await openOnDevice(app);
  await app.click('#models-sheet .od-tab[data-tab="image"]');
  const an = app.locator('.od-row[data-id="anima-wai-turbo"]');
  await expect(an).toContainText('on this phone', { timeout: 10000 });
  // decision 335: the one on the phone comes first in the list (it is eleventh in the list's own order)
  // Chronicle's pick for this phone first (decision 383), then the ones on the phone (decision 335)
  await expect(app.locator('#od-image-list > .od-row').first()).toHaveAttribute('data-id', 'novaanime-v3-turbo-lora');
  await expect(app.locator('#od-image-list > .od-row').nth(1)).toHaveAttribute('data-id', 'anima-wai-turbo');
  await expect(app.locator('#od-image-list > .od-row').nth(2)).toHaveAttribute('data-id', 'sd-absolutereality');
  const low = an.locator('.od-anima label', { hasText: 'Low RAM' });
  await expect(low.locator('input')).toBeChecked();
  await expect(low.locator('input')).toBeEnabled();
  await expect(low).toHaveAttribute('title', /less than 16 GB all of it at once may not fit.*turn it back on/);
  await toStudio(app);
  await app.selectOption('#od-img-model', 'anima-wai-turbo');
  await app.fill('#od-prompt', '1girl, rain');
  await app.click('#od-generate');
  await expect(app.locator('#od-gen-status')).toContainText('Made 1024 × 1024');
  expect(await app.evaluate(() => globalThis.__calls.gens.at(-1))).toMatchObject({ kind: 'anima', name: 'anima-wai-turbo', lowram: true });
  // one DiT half at a time, then Low RAM off: sent off, and a failure says what to do
  await toModels(app);
  await an.locator('.od-anima label', { hasText: 'One DiT half' }).locator('input').check();
  await an.locator('.od-anima label', { hasText: 'Low RAM' }).locator('input').uncheck();
  await expect(an.locator('.od-anima label', { hasText: 'Low RAM' }).locator('input')).not.toBeChecked();
  await toStudio(app);
  await app.click('#od-generate');
  await expect(app.locator('#od-gen-status')).toContainText('Made 1024 × 1024');
  expect(await app.evaluate(() => globalThis.__calls.gens.at(-1))).toMatchObject({ kind: 'anima', lowram: false, seqDit: false });
  await app.evaluate(() => {
    const gen = globalThis.__ocmLocalDream.generate;
    globalThis.__ocmLocalDream.generate = async (o) => {
      globalThis.__calls.gens.push(o);
      globalThis.__ocmLocalDream.generate = gen;
      throw new Error('the image engine stopped (exit 9)');
    };
  });
  await app.click('#od-generate');
  await expect(app.locator('#od-gen-status')).toContainText('Could not make it: the image engine stopped (exit 9) – Low RAM is off for this model; turn it back on');
  // the engine refusing the request is not blamed on it (decision 334 review)
  await app.evaluate(() => {
    const gen = globalThis.__ocmLocalDream.generate;
    globalThis.__ocmLocalDream.generate = async () => {
      globalThis.__ocmLocalDream.generate = gen;
      throw new Error('the image engine answered 400: bad prompt');
    };
  });
  await app.click('#od-generate');
  await expect(app.locator('#od-gen-status')).toHaveText(/Could not make it: the image engine answered 400: bad prompt$/);
  // back on: the one-half switch is as it was, and a failure no longer blames Low RAM
  await toModels(app);
  await an.locator('.od-anima label', { hasText: 'Low RAM' }).locator('input').check();
  await expect(an.locator('.od-anima label', { hasText: 'One DiT half' }).locator('input')).toBeChecked();
  await app.evaluate(() => {
    const gen = globalThis.__ocmLocalDream.generate;
    globalThis.__ocmLocalDream.generate = async () => {
      globalThis.__ocmLocalDream.generate = gen;
      throw new Error('the image engine stopped (exit 9)');
    };
  });
  await toStudio(app);
  await app.click('#od-generate');
  await expect(app.locator('#od-gen-status')).toHaveText(/Could not make it: the image engine stopped \(exit 9\)$/);
});

// decision 320: the picture history, settings as text both ways, and tag suggestions from an imported list
test('picture history: kept with its settings, searched, used again, exported and imported; settings pasted; tags suggested', async ({ app }) => {
  await app.addInitScript(fakes);
  await app.addInitScript(() => {
    // the clipboard, as the test sees it
    globalThis.__clip = '';
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: async (t) => void (globalThis.__clip = t), readText: async () => globalThis.__clip } });
  });
  await app.reload();
  await app.waitForSelector('body[data-ready="1"]');
  await openOnDevice(app);
  await app.click('#models-sheet .od-tab[data-tab="image"]');
  await app.locator('.od-row[data-id="sd-anythingv5"] .od-acts .ghost-btn').click();
  await toStudio(app);
  await expect(app.locator('#od-imagine')).toBeVisible({ timeout: 5000 });
  await expect(app.locator('#od-hist-open')).toHaveText('🕘 History');
  await app.selectOption('#od-steps', '30');
  await app.fill('#od-prompt', 'a fox in snow');
  await app.fill('#od-negative', 'blurry');
  await app.fill('#od-seed', '7');
  await app.click('#od-generate');
  await expect(app.locator('#od-gen-status')).toContainText('seed 7');
  await expect(app.locator('#od-hist-open')).toHaveText('🕘 History (1)');
  const settings = 'a fox in snow\nNegative prompt: blurry\nSteps: 30, Sampler: DPM++ 2M, CFG scale: 7.5, Seed: 7, Size: 512x512, Model: Anything V5, Model id: sd-anythingv5';
  await app.click('#od-gen-out .od-copy-settings');
  expect(await app.evaluate(() => globalThis.__clip)).toBe(settings);
  // a second picture, then the history: newest first, searchable, with what each was made with
  await app.fill('#od-prompt', 'a lighthouse');
  await app.click('#od-generate');
  await expect(app.locator('#od-hist-open')).toHaveText('🕘 History (2)');
  await app.click('#od-hist-open');
  await expect(app.locator('#od-history-sheet')).toHaveClass(/open/);
  await expect(app.locator('#odh-grid .odh-cell')).toHaveCount(2);
  await expect(app.locator('#odh-count')).toContainText('2 pictures');
  await expect(app.locator('#odh-model option')).toHaveText(['All models', 'Anything V5']);
  await app.fill('#odh-q', 'FOX');
  await expect(app.locator('#odh-grid .odh-cell')).toHaveCount(1);
  await expect(app.locator('#odh-count')).toContainText('1 of 2 pictures');
  await app.click('#odh-grid .odh-cell');
  await expect(app.locator('#odh-params')).toHaveText(settings);
  await app.click('#odh-copy');
  expect(await app.evaluate(() => globalThis.__clip)).toBe(settings);
  // used again: the prompt, what to leave out, the seed and the steps are back in the Image tab
  await app.fill('#od-prompt', 'something else');
  await app.selectOption('#od-steps', '12');
  await app.click('#odh-use');
  await expect(app.locator('#od-history-sheet')).not.toHaveClass(/open/);
  await expect(app.locator('#od-prompt')).toHaveValue('a fox in snow');
  await expect(app.locator('#od-negative')).toHaveValue('blurry');
  await expect(app.locator('#od-seed')).toHaveValue('7');
  await expect(app.locator('#od-steps')).toHaveValue('30');

  // settings a web UI wrote, pasted: a model not on this phone is said; the size becomes the shape that makes it
  await app.evaluate(() => (globalThis.__clip = 'cat ears, smile\nNegative prompt: lowres\nSteps: 20, Sampler: Euler a, Schedule type: Karras, CFG scale: 5, Seed: 99, Size: 512x384, Model: Nope XL, Version: v1.10'));
  await app.click('#od-paste-settings');
  // seen first, nothing changed yet
  await expect(app.locator('#od-paste-sheet')).toHaveClass(/open/);
  await expect(app.locator('#odp-preview')).toHaveText('Replaces the prompt, what to leave out and sets 20 steps, sampler euler a, CFG 5, seed 99, 512 × 384, model Nope XL.');
  await expect(app.locator('#od-prompt')).toHaveValue('a fox in snow');
  await app.click('#odp-use');
  await expect(app.locator('#od-paste-sheet')).not.toHaveClass(/open/);
  await expect(app.locator('#toast')).toContainText('Nope XL is not on this phone: the settings are for Anything V5');
  await expect(app.locator('#od-prompt')).toHaveValue('cat ears, smile');
  await expect(app.locator('#od-negative')).toHaveValue('lowres');
  await expect(app.locator('#od-seed')).toHaveValue('99');
  await expect(app.locator('#od-steps')).toHaveValue('20');
  await expect(app.locator('#od-sampler')).toHaveValue('euler_a');
  await expect(app.locator('#od-cfg')).toHaveValue('5');
  await expect(app.locator('#od-shape')).toHaveValue('landscape');
  await expect(app.locator('#od-size-note')).toHaveText('512 × 384 pixels');
  await app.evaluate(() => (navigator.clipboard.readText = async () => Promise.reject(new Error('not allowed'))));
  await app.click('#od-paste-settings');
  await expect(app.locator('#odp-text')).toHaveValue('');
  await expect(app.locator('#odp-use')).toBeDisabled();
  await app.fill('#odp-text', 'just words');
  await expect(app.locator('#odp-preview')).toContainText('not a picture\'s settings');
  await app.fill('#odp-text', 'a big seed\nSteps: 20, Seed: 3500000000');
  await app.click('#odp-use');
  await expect(app.locator('#toast')).toContainText('seed 3500000000 is bigger than this engine takes, so a new one is used');
  await expect(app.locator('#od-seed')).toHaveValue('');
  await expect(app.locator('#od-prompt')).toHaveValue('a big seed');
  await app.evaluate(() => (globalThis.__clip = 'cat ears, smile\nNegative prompt: lowres\nSteps: 20, Sampler: Euler a, CFG scale: 5, Seed: 99, Size: 512x384'));
  await app.evaluate(() => (navigator.clipboard.readText = async () => globalThis.__clip));
  await app.click('#od-paste-settings');
  await app.click('#odp-use');
  await app.click('#od-generate');
  await expect(app.locator('#od-gen-status')).toContainText('seed 99');
  // decision 541: its "Schedule type: Karras" is taken too – local-dream's Euler a Karras
  expect(await app.evaluate(() => globalThis.__calls.gens.at(-1))).toMatchObject({ prompt: 'cat ears, smile', negative: 'lowres', steps: 20, cfg: 5, scheduler: 'euler_a_karras', seed: 99, width: 512, height: 384 });

  // export: a zip with each PNG carrying its settings and history.json; deleted, then imported back
  await app.click('#od-hist-open');
  await expect(app.locator('#odh-grid .odh-cell')).toHaveCount(3);
  const [dl] = await Promise.all([app.waitForEvent('download'), app.click('#odh-export')]);
  expect(dl.suggestedFilename()).toMatch(/^chronicle-pictures-\d{4}-\d{2}-\d{2}\.zip$/);
  const zipPath = await dl.path();
  const fs = await import('node:fs');
  const { unzipSync, strFromU8 } = await import('fflate');
  const zip = unzipSync(fs.readFileSync(zipPath));
  const names = Object.keys(zip);
  expect(names.filter((n) => n.endsWith('.png'))).toHaveLength(3);
  const j = JSON.parse(strFromU8(zip['history.json']));
  expect(j.pictures.map((p) => p.params.prompt).sort()).toEqual(['a fox in snow', 'a lighthouse', 'cat ears, smile']);
  const foxPng = zip[j.pictures.find((p) => p.params.prompt === 'a fox in snow').file];
  expect(Buffer.from(foxPng).toString('latin1')).toContain(`tEXtparameters\u0000${settings}`);
  app.once('dialog', (d) => d.accept());
  await app.click('#odh-clear');
  await expect(app.locator('#odh-grid .odh-cell')).toHaveCount(0);
  await expect(app.locator('#odh-count')).toContainText('No pictures yet');
  await app.setInputFiles('#odh-file', zipPath);
  await expect(app.locator('#odh-grid .odh-cell')).toHaveCount(3);
  await expect(app.locator('#toast')).toContainText('3 pictures added to the history');
  // the same zip again: nothing twice
  await app.setInputFiles('#odh-file', zipPath);
  await expect(app.locator('#toast')).toContainText('These pictures are in the history already');
  await expect(app.locator('#odh-grid .odh-cell')).toHaveCount(3);
  await app.fill('#odh-q', 'fox');
  await app.click('#odh-grid .odh-cell');
  await expect(app.locator('#odh-params')).toHaveText(settings);
  // a PNG from elsewhere: its settings are read from it
  await app.click('#odh-back');
  await app.setInputFiles('#odh-file', { name: 'web-ui.png', mimeType: 'image/png', buffer: Buffer.from(foxPng) });
  await app.fill('#odh-q', '');
  await expect(app.locator('#odh-grid .odh-cell')).toHaveCount(4);
  // Keep: none – nothing more is kept, what is there stays
  await app.selectOption('#odh-keep', '0');
  await app.click('#od-history-sheet [data-close]');
  await app.click('#od-generate');
  await expect(app.locator('#od-gen-status')).toContainText('Made');
  await expect(app.locator('#od-hist-open')).toHaveText('🕘 History (4)');

  // tag suggestions from an imported list
  await expect(app.locator('#od-tags-info')).toContainText('off');
  const csv = ['1girl,0,5000000,"1girls"', 'long_hair,0,3000000,"longhair"', 'looking_at_viewer,0,2500000,', 'hatsune_miku,4,100000,"miku"', 'smile,0,2000000,', 'blush,0,1900000,', 'short_hair,0,1800000,', 'open_mouth,0,1700000,', 'blue_eyes,0,1600000,', 'red_eyes,0,1500000,', 'hat,0,1400000,'].join('\n');
  await app.setInputFiles('#od-tags-file', { name: 'danbooru.csv', mimeType: 'text/csv', buffer: Buffer.from(csv) });
  await expect(app.locator('#od-tags-info')).toContainText('11 tags from danbooru.csv');
  await app.fill('#od-prompt', '');
  await app.locator('#od-prompt').pressSequentially('1girl, lo');
  const bar = app.locator('#od-prompt + .od-tag-bar');
  await expect(bar.locator('.od-tag')).toHaveCount(2);
  await expect(bar.locator('.od-tag')).toHaveText(['long hair3M', 'looking at viewer2.5M']);
  await bar.locator('.od-tag').first().click();
  await expect(app.locator('#od-prompt')).toHaveValue('1girl, long hair, ');
  await app.locator('#od-prompt').pressSequentially('miku');
  await expect(bar.locator('.od-tag')).toHaveText(['miku → hatsune miku100k']);
  await bar.locator('.od-tag').click();
  await expect(app.locator('#od-prompt')).toHaveValue('1girl, long hair, hatsune miku, ');
  // kept over a reload
  await app.reload();
  await app.waitForSelector('body[data-ready="1"]');
  await closeStudio(app);
  await openOnDevice(app);
  await app.click('#models-sheet .od-tab[data-tab="image"]');
  await toStudio(app);
  await expect(app.locator('#od-tags-info')).toContainText('11 tags');
  await expect(app.locator('#od-hist-open')).toHaveText('🕘 History (4)', { timeout: 10000 });
});

test('downloads and upkeep: the mirror, temporary files cleaned, the engine\'s caches cleared, the logs', async ({ app }) => {
  await app.addInitScript(() => {
    globalThis.__ramGb = 15.3; // Anima fits
    globalThis.__keepFiles = true;
    globalThis.__temp = [
      { kind: 'download', bytes: 1.5 * 1024 ** 3, name: 'anima-base-turbo.part' },
      { kind: 'download', bytes: 0.5 * 1024 ** 3, name: 'x.part' },
      { kind: 'share', bytes: 2 * 1024 ** 2, name: 'share' },
    ];
    globalThis.__caches = [
      { name: 'anything-v5', bytes: 300 * 1024 ** 2 },
      { name: 'stranger', bytes: 10 * 1024 ** 2 },
      { name: 'other', bytes: 5 * 1024 ** 2 },
    ];
  });
  await app.addInitScript(fakes);
  await app.reload();
  await app.waitForSelector('body[data-ready="1"]');
  await openOnDevice(app);
  const box = app.locator('#od-upkeep');
  await expect(box).toBeVisible();
  await box.locator('summary').click();
  // the caches, by model name where the folder is known
  const rows = app.locator('#od-cache-list .od-emb-row');
  await expect(rows).toHaveCount(3);
  await expect(rows.nth(0)).toContainText('300 MB');
  await expect(rows.nth(1)).toContainText('stranger');
  await expect(app.locator('#od-cache-all')).toBeVisible();
  // the mirror: a model with a checksum comes from hf-mirror.com, its checksum unchanged
  await app.selectOption('#od-source', 'hf-mirror');
  await app.click('#models-sheet .od-tab[data-tab="image"]');
  const an = app.locator('.od-row[data-id="anima-base-turbo"]');
  await an.locator('.od-acts .ghost-btn').click();
  await expect(an).toContainText('on this phone', { timeout: 15000 });
  const dl = await app.evaluate(() => globalThis.__calls.downloads.find((d) => d.id === 'anima-base-turbo'));
  expect(dl.url).toBe('https://hf-mirror.com/xororz/anima-qnn/resolve/69016e97f681a6de9aa34e55222c2ba697b7ec8e/anima_base_v1_turbo_qnn2.28_8gen3.zip');
  expect(dl.sha256).toBe('c9e21f7bd437581502088af62cdd0eb3c15c51d317a81e60ee2207b6f664b942');
  // temporary files: what they are, asked first; Cancel keeps them
  const asked = [];
  app.on('dialog', (d) => {
    asked.push(d.message());
    d[asked.length === 1 ? 'dismiss' : 'accept']();
  });
  await app.click('#od-clean-temp');
  await expect.poll(() => asked.length).toBe(1);
  expect(asked[0]).toContain('Free 2.0 GB?');
  expect(asked[0]).toContain('2 downloads that did not finish (2.0 GB) – they start again from nothing');
  expect(asked[0]).toContain('1 copy made for sharing (2 MB)');
  expect(await app.evaluate(() => globalThis.__calls.cleans?.length || 0)).toBe(0);
  await app.click('#od-clean-temp');
  await expect(app.locator('.toast').last()).toContainText('Freed 2.0 GB');
  expect(await app.evaluate(() => globalThis.__calls.cleans)).toEqual([{ clean: true }]);
  await app.click('#od-clean-temp');
  await expect(app.locator('.toast').last()).toContainText('No temporary files to clean');
  // a cache cleared, asked first
  await expect(rows).toHaveCount(3);
  await rows.filter({ hasText: 'stranger' }).locator('button').click();
  await expect(rows).toHaveCount(2);
  expect(asked.at(-1)).toContain("Clear stranger's cache?");
  expect(await app.evaluate(() => globalThis.__calls.clears)).toEqual([{ name: 'stranger' }]);
  // every model's at once
  await app.click('#od-cache-all');
  await expect(app.locator('#od-cache-list')).toContainText('No model has a cache now.');
  expect(asked.at(-1)).toContain("Clear every model's cache?");
  expect(await app.evaluate(() => globalThis.__calls.clears.at(-1))).toEqual({ name: '' });
  await expect(app.locator('#od-cache-all')).toBeHidden();
  // the logs, in the text viewer, to read before sharing
  await app.click('#od-logs');
  await expect(app.locator('#preview-sheet')).toHaveClass(/open/);
  await expect(app.locator('#preview-title')).toHaveText('🧾 Logs');
  await expect(app.locator('#preview-body')).toContainText('model loaded in 2.1 s');
  await expect(app.locator('#preview-body')).toContainText('LocalDream generate');
  await expect(app.locator('#preview-body')).toContainText('Read them before you do');
  // decision 562: with Android's records of native crashes, when it has any
  await expect(app.locator('#preview-body')).toContainText('== Native crashes Android recorded ==');
});

test('another phone\'s engine: lending is asked first and shows a code; a request is checked and answered; using it makes the picture there', async ({ app }) => {
  await app.addInitScript(fakes);
  await app.reload();
  await app.waitForSelector('body[data-ready="1"]');
  await openOnDevice(app);
  await app.click('#models-sheet .od-tab[data-tab="image"]');
  await app.locator('.od-row[data-id="sd-anythingv5"] .od-acts .ghost-btn').click();
  await toStudio(app);
  await expect(app.locator('#od-imagine')).toBeVisible({ timeout: 5000 });
  // lending: off until started, asked first (No keeps it off)
  const asked = [];
  let yes = false;
  app.on('dialog', (d) => {
    asked.push(d.message());
    d[yes ? 'accept' : 'dismiss']();
  });
  await toModels(app);
  const lend = app.locator('#od-lend');
  await lend.locator('summary').click();
  await expect(app.locator('#od-lend-on')).toBeHidden();
  await app.click('#od-lend-start');
  await expect.poll(() => asked.length).toBe(1);
  expect(asked[0]).toContain('the Wi-Fi “Home”');
  expect(asked[0]).toContain('without encryption');
  expect(await app.evaluate(() => globalThis.__calls.serves || [])).toEqual([]);
  yes = true;
  await app.click('#od-lend-start');
  await expect(app.locator('#od-lend-on')).toBeVisible();
  await expect(app.locator('#od-lend-addr')).toHaveText('192.168.1.30');
  await expect(app.locator('#od-lend-code')).toHaveText('ABCD-EFGH-JK');
  expect(await app.evaluate(() => globalThis.__calls.serves)).toEqual([{ address: '192.168.1.30' }]);
  expect(await app.evaluate(() => globalThis.__calls.offered)).toEqual([{ id: 'sd-anythingv5', name: 'Anything V5' }]);
  // a request from the other phone: made here, answered, and not kept in this phone's history
  await app.evaluate(() => globalThis.__lanEmit('lanRequest', { rid: 'r1', from: '192.168.1.40', request: { prompt: 'a red boat', modelId: 'sd-anythingv5', steps: 12, seed: 5, shape: 'square', size: 512 } }));
  await expect.poll(() => app.evaluate(() => (globalThis.__calls.replies || []).length)).toBe(1);
  const rep = await app.evaluate(() => globalThis.__calls.replies[0]);
  expect(rep).toMatchObject({ rid: 'r1', seed: 5, width: 512, height: 512, model: 'Anything V5' });
  expect(rep.png).toMatch(/^iVBOR/);
  const gen = await app.evaluate(() => globalThis.__calls.gens.at(-1));
  expect(gen).toMatchObject({ prompt: 'a red boat', steps: 12, seed: 5 });
  await expect(app.locator('#od-lend-status')).toContainText('Made a picture for 192.168.1.40');
  await toStudio(app);
  await expect(app.locator('#od-hist-open')).toHaveText('🕘 History');
  // a model it does not offer, and a request with no prompt: refused
  await app.evaluate(() => globalThis.__lanEmit('lanRequest', { rid: 'r2', from: '192.168.1.40', request: { prompt: 'x', modelId: 'sd-other' } }));
  await app.evaluate(() => globalThis.__lanEmit('lanRequest', { rid: 'r3', from: '192.168.1.40', request: { modelId: 'sd-anythingv5' } }));
  await expect.poll(() => app.evaluate(() => globalThis.__calls.replies.length)).toBe(3);
  expect(await app.evaluate(() => globalThis.__calls.replies.slice(1))).toEqual([
    { rid: 'r2', error: 'that model is not offered by this phone' },
    { rid: 'r3', error: 'no prompt' },
  ]);
  // (one unserve at the start: a server left from before a reload is stopped)
  await toModels(app);
  await app.click('#od-lend-stop');
  await expect(app.locator('#od-lend-off')).toBeVisible();
  expect(await app.evaluate(() => globalThis.__calls.unserved)).toBe(2);

  // using another phone: an address on the Wi-Fi (not a name) and its code
  await toStudio(app);
  await app.click('#od-lan-use');
  await app.fill('#odl-host', 'printer.local');
  await app.fill('#odl-code', 'ABCD-EFGH-JK');
  await app.click('#odl-go');
  await expect(app.locator('#odl-msg')).toContainText('not a name');
  await app.fill('#odl-host', '192.168.1.40');
  await app.fill('#odl-code', 'abcd efgh jx');
  await app.click('#odl-go');
  await expect(app.locator('#odl-msg')).toContainText('the pairing code is not right');
  await app.fill('#odl-code', 'abcd-efgh-jk');
  await app.click('#odl-go');
  await expect(app.locator('#odl-msg')).toContainText('Connected: Anything V5, Other.');
  expect(await app.evaluate(() => globalThis.__calls.info)).toEqual({ host: '192.168.1.40', port: 47830, code: 'ABCDEFGHJK' });
  await app.locator('#od-lan-sheet [data-close]').click();
  // the Image tab: made on the other phone, with the models it offers that this app knows
  await expect(app.locator('#od-engine')).toHaveValue('lan');
  await expect(app.locator('#od-img-model option')).toHaveCount(1);
  const gens = await app.evaluate(() => globalThis.__calls.gens.length);
  await app.fill('#od-prompt', 'a lighthouse');
  await app.fill('#od-seed', '');
  await app.click('#od-generate');
  await expect(app.locator('#od-gen-status')).toContainText('seed 99');
  await expect(app.locator('#od-gen-status')).toContainText('other phone (192.168.1.40');
  const req = await app.evaluate(() => globalThis.__calls.remote[0]);
  expect(req).toMatchObject({ host: '192.168.1.40', port: 47830, code: 'ABCDEFGHJK', request: { prompt: 'a lighthouse', modelId: 'sd-anythingv5' } });
  expect(req.request.seed).toBeUndefined();
  expect(await app.evaluate(() => globalThis.__calls.gens.length)).toBe(gens); // not drawn here
  await expect(app.locator('#od-hist-open')).toHaveText('🕘 History (1)');
  // on another Wi-Fi: not sent anywhere
  await app.evaluate(() => (globalThis.__net = { ...globalThis.__net, gateway: '10.0.0.1', ipv4: ['10.0.0.5/24'], ssid: 'Cafe' }));
  await app.click('#od-generate');
  await expect(app.locator('#od-gen-status')).toContainText('another Wi-Fi');
  expect(await app.evaluate(() => globalThis.__calls.remote.length)).toBe(1);
  // back to this phone
  await app.selectOption('#od-engine', 'phone');
  await app.click('#od-generate');
  await expect.poll(() => app.evaluate(() => globalThis.__calls.gens.length)).toBe(gens + 1);
});

// decision 326: "Starting the image engine" only when it starts, with why; it stays loaded as long as chosen
test('the image engine: started once and said why; a loaded one makes the next picture at once; how long it stays', async ({ app }) => {
  await app.addInitScript(fakes);
  await app.reload();
  await app.waitForSelector('body[data-ready="1"]');
  await openOnDevice(app);
  await app.click('#models-sheet .od-tab[data-tab="image"]');
  await app.locator('.od-row[data-id="sd-anythingv5"] .od-acts .ghost-btn').click();
  await toStudio(app);
  await expect(app.locator('#od-imagine')).toBeVisible({ timeout: 5000 });
  await expect(app.locator('#od-keep')).toHaveValue('10');
  await app.evaluate(() => (globalThis.__holdStart = true));
  await app.fill('#od-prompt', 'a red kite');
  await app.click('#od-generate');
  await expect(app.locator('#od-gen-status')).toHaveText('Starting the image engine (the first time takes a while)…');
  await expect(app.locator('#od-live')).toContainText('Starting the image engine…');
  await app.evaluate(() => globalThis.__releaseStart());
  await expect(app.locator('#od-gen-status')).toContainText('Made ');
  // loaded now: the next picture is made at once, and said so
  await app.click('#od-generate');
  await expect(app.locator('#od-gen-status')).toHaveText('Getting ready…');
  await expect(app.locator('#od-live')).toContainText('Getting ready…');
  await app.evaluate(() => globalThis.__releaseStart());
  await expect(app.locator('#od-gen-status')).toContainText('Made ');
  // a size the running engine was not started for (an NPU patch, say): the phone starts it again, and that is said
  await app.evaluate(() => (globalThis.__keyBySize = true));
  await app.click('#od-generate');
  await expect(app.locator('#od-gen-status')).toHaveText('Starting the image engine (another model or size needs it)…');
  await app.evaluate(() => globalThis.__releaseStart());
  await expect(app.locator('#od-gen-status')).toContainText('Made ');
  // stopped from outside the app's own reasons – the next start says it had stopped
  await app.evaluate(() => globalThis.__ocmLocalDream.stop());
  await app.click('#od-generate');
  await expect(app.locator('#od-gen-status')).toHaveText('Starting the image engine (it had stopped)…');
  await app.evaluate(() => globalThis.__releaseStart());
  await expect(app.locator('#od-gen-status')).toContainText('Made ');
  // the choice is kept
  await studioSettings(app);
  await app.selectOption('#od-keep', '0');
  await closeStudio(app);
  await openOnDevice(app);
  await app.click('#models-sheet .od-tab[data-tab="image"]');
  await toStudio(app);
  await expect(app.locator('#od-keep')).toHaveValue('0');
});

// decision 359: Anima Turbo follows a guide picture's layout and pose – the guide reader fetched the first time
test('Anima Turbo: a guide picture, its reader downloaded once, followed as closely as asked, no painting', async ({ app }) => {
  await app.addInitScript(() => (globalThis.__files0 = [{ name: 'anima-turbo-11', bytes: 4305539620, folder: true }]));
  await app.addInitScript(fakes);
  await app.addInitScript(() => (globalThis.__ramGb = 11.2));
  await app.reload();
  await app.waitForSelector('body[data-ready="1"]');
  await openOnDevice(app);
  await app.click('#models-sheet .od-tab[data-tab="image"]');
  await expect(app.locator('.od-row[data-id="anima-turbo-11"]')).toContainText('on this phone', { timeout: 10000 });
  await toStudio(app);
  await app.selectOption('#od-img-model', 'anima-turbo-11');
  const png = (w, h) =>
    app.evaluate(
      ([w, h]) => {
        const c = document.createElement('canvas');
        c.width = w;
        c.height = h;
        c.getContext('2d').fillRect(0, 0, w, h);
        return c.toDataURL('image/png').split(',')[1];
      },
      [w, h],
    );
  await app.setInputFiles('#od-init-file', { name: 'pose.png', mimeType: 'image/png', buffer: Buffer.from(await png(600, 1000), 'base64') });
  await expect(app.locator('#od-init-box')).toBeVisible();
  // its own control: how closely to follow it; no "how much to change", no painting
  await expect(app.locator('#od-guide-f')).toBeVisible();
  await expect(app.locator('#od-strength-f')).toBeHidden();
  await expect(app.locator('#od-mask-toggle')).toBeHidden();
  await expect(app.locator('#od-init-note')).toContainText('keeps this one’s layout and pose');
  await expect(app.locator('#od-shape')).toHaveValue('portrait');
  await app.selectOption('#od-size', '768');
  await app.fill('#od-prompt', '1girl, school uniform, cherry blossoms');
  await app.click('#od-generate');
  await expect(app.locator('#od-gen-status')).toContainText('Made 576 × 1024');
  await expect(app.locator('#od-gen-status')).toContainText("following the guide picture's layout (1)");
  const dl = await app.evaluate(() => globalThis.__calls.downloads.filter((d) => /guide/.test(d.id)));
  expect(dl).toHaveLength(1);
  expect(dl[0]).toMatchObject({ name: 'anima-guide.bin', size: 2838528, sha256: 'be08e2562eee3ef4a528e4c79b3c05b2489ab0266f3e885ea03df7e39dd58fbc' });
  expect(dl[0].url).toContain('/ms/guide.bin');
  const g = await app.evaluate(() => globalThis.__calls.gens.at(-1));
  expect(g).toMatchObject({ kind: 'animaturbo', width: 576, height: 1024, guide: 1, guideFile: 'anima-guide.bin' });
  expect(g.image.length).toBeGreaterThan(100);
  expect(g.denoise).toBeUndefined();
  expect(g.mask).toBeUndefined();
  // followed more strictly, and the reader is not fetched again
  await app.locator('#od-guide').evaluate((n) => {
    n.value = '1.3';
    n.dispatchEvent(new Event('input'));
  });
  await expect(app.locator('#od-guide-val')).toHaveText('1.3');
  await app.click('#od-generate');
  await expect(app.locator('#od-gen-status')).toContainText("following the guide picture's layout (1.3)");
  expect(await app.evaluate(() => globalThis.__calls.gens.at(-1).guide)).toBe(1.3);
  expect(await app.evaluate(() => globalThis.__calls.downloads.filter((d) => /guide/.test(d.id)).length)).toBe(1);
});

// decision 357: an Anima Turbo zip built at home with 1024 × 1024 – its sizes read at import, and 1024 offered
test('an Anima Turbo zip of one\'s own offers the sizes its build holds, 1024 × 1024 among them', async ({ app }) => {
  await app.addInitScript(() => {
    globalThis.__picks = [{
      name: 'novaanime-1024.zip', bytes: 3.6e9,
      files: ['part0.bin', 'part1.bin', 'part2.bin', 'part3.bin', 'text.bin', 'dec.bin', 'qwen_embed_q8.raw', 't5_embed_f16.raw', 'qwen_tokenizer.json', 't5_tokenizer.json'],
      sizes: ['384x672', '672x384', '512x512', '1024x576', '576x1024', '768x768', '1024x1024'],
    }];
    globalThis.__keepFiles = true; // its folder is still on the phone after the reload
  });
  await app.addInitScript(fakes);
  await app.addInitScript(() => (globalThis.__ramGb = 11.2));
  await app.reload();
  await app.waitForSelector('body[data-ready="1"]');
  await openOnDevice(app);
  await app.click('#models-sheet .od-tab[data-tab="image"]');
  await app.click('#od-own-zip');
  const form = app.locator('#od-own-form');
  await form.locator('.od-own-name').fill('Nova 1024');
  await form.locator('.od-own-pick').click();
  await expect(app.locator('#toast')).toContainText('Nova 1024 is on this phone');
  await expect(app.locator('#od-own-list .od-row', { hasText: 'Nova 1024' })).toContainText('Your own Anima Turbo model, from a zip (NPU)');
  const id = await app.locator('#od-own-list .od-row', { hasText: 'Nova 1024' }).getAttribute('data-id');
  await toStudio(app);
  await app.selectOption('#od-img-model', id);
  await expect(app.locator('#od-size option')).toHaveText(['Largest (1024)', 'Larger (768)', 'Large (512)']);
  await app.selectOption('#od-shape', 'square');
  await app.selectOption('#od-size', '1024');
  await app.fill('#od-prompt', '1girl, autumn forest');
  await app.click('#od-generate');
  await expect(app.locator('#od-gen-status')).toContainText('Made 1024 × 1024');
  expect(await app.evaluate(() => globalThis.__calls.gens.at(-1))).toMatchObject({ kind: 'animaturbo', name: id, width: 1024, height: 1024, steps: 8 });
  // no tall 1024 in this build: a portrait at 1024 is its largest portrait
  await app.selectOption('#od-shape', 'portrait');
  await app.click('#od-generate');
  await expect(app.locator('#od-gen-status')).toContainText('Made 576 × 1024');
  // kept with its sizes after a reload
  await app.reload();
  await app.waitForSelector('body[data-ready="1"]');
  await closeStudio(app);
  await openOnDevice(app);
  await app.click('#models-sheet .od-tab[data-tab="image"]');
  await toStudio(app);
  await app.selectOption('#od-img-model', id);
  await expect(app.locator('#od-size option')).toHaveText(['Largest (1024)', 'Larger (768)', 'Large (512)']);
});

// decision 493: an Anima Turbo model of one's own gets its picture encoder (enc.bin) – then it starts from a picture and
// redraws a painted part; following a picture's layout stays a choice
test('Anima Turbo with a picture encoder: added on its card, starts from a picture, paints a part, or follows the layout', async ({ app }) => {
  await app.addInitScript(() => {
    globalThis.__picks = [
      { name: 'nova.zip', bytes: 3.6e9, files: ['part0.bin', 'part1.bin', 'part2.bin', 'part3.bin', 'text.bin', 'dec.bin', 'qwen_embed_q8.raw', 't5_embed_f16.raw', 'qwen_tokenizer.json', 't5_tokenizer.json'], sizes: ['384x672', '672x384', '512x512', '1024x576', '576x1024', '768x768'] },
      { name: 'enc.bin', bytes: 3.1e6, files: ['enc.bin'], encSizes: ['512x512', '768x768', '1024x1024'] },
    ];
    globalThis.__keepFiles = true;
  });
  await app.addInitScript(fakes);
  await app.addInitScript(() => (globalThis.__ramGb = 11.2));
  await app.reload();
  await app.waitForSelector('body[data-ready="1"]');
  await openOnDevice(app);
  await app.click('#models-sheet .od-tab[data-tab="image"]');
  await app.click('#od-own-zip');
  await app.locator('#od-own-form .od-own-name').fill('Nova');
  await app.locator('#od-own-form .od-own-pick').click();
  await expect(app.locator('#toast')).toContainText('Nova is on this phone');
  const row = app.locator('#od-own-list .od-row', { hasText: 'Nova' });
  const id = await row.getAttribute('data-id');
  // without an encoder: a picture is a guide only
  await toStudio(app);
  await app.selectOption('#od-img-model', id);
  await expect(app.locator('#od-init-pick')).toHaveText('🖼 Follow a picture’s layout');
  await expect(app.locator('#od-turbo-pic-f')).toBeHidden();
  await closeStudio(app);
  await openOnDevice(app);
  await app.click('#models-sheet .od-tab[data-tab="image"]');
  // the encoder added on its card: the sizes it has among the model's (1024 × 1024 is not one of them)
  await row.locator('.od-enc-add').click();
  await expect(app.locator('#toast')).toContainText('Nova now starts from a picture (512 × 512, 768 × 768, 1024 × 1024)');
  // decision 495: one file for all Anima Turbo models, in its own folder
  expect(await app.evaluate(() => globalThis.__calls.imports.at(-1))).toEqual({ folder: 'anima-encoder', as: 'enc.bin' });
  await expect(row.locator('.od-enc-add')).toHaveText('🖼 Picture encoder ✓');
  await toStudio(app);
  await app.selectOption('#od-img-model', id);
  await expect(app.locator('#od-init-pick')).toHaveText('🖼 Start from a picture');
  const png = (w, h) =>
    app.evaluate(
      ([w, h]) => {
        const c = document.createElement('canvas');
        c.width = w;
        c.height = h;
        const g = c.getContext('2d');
        g.fillStyle = '#3a6';
        g.fillRect(0, 0, w, h);
        return c.toDataURL('image/png').split(',')[1];
      },
      [w, h],
    );
  await app.setInputFiles('#od-init-file', { name: 'start.png', mimeType: 'image/png', buffer: Buffer.from(await png(800, 800), 'base64') });
  await expect(app.locator('#od-init-box')).toBeVisible();
  // a start: how much to change, and painting; the choice of how the picture is used
  await expect(app.locator('#od-turbo-pic-f')).toBeVisible();
  await expect(app.locator('#od-turbo-pic')).toHaveValue('start');
  await expect(app.locator('#od-strength-f')).toBeVisible();
  await expect(app.locator('#od-guide-f')).toBeHidden();
  await expect(app.locator('#od-mask-toggle')).toBeVisible();
  await app.selectOption('#od-size', '768');
  await app.fill('#od-prompt', '1girl, garden');
  await app.click('#od-generate');
  await expect(app.locator('#od-gen-status')).toContainText('Made 768 × 768');
  let g = await app.evaluate(() => globalThis.__calls.gens.at(-1));
  expect(g).toMatchObject({ kind: 'animaturbo', name: id, width: 768, height: 768, denoise: 0.6 });
  expect(g.image.length).toBeGreaterThan(100);
  expect(g.guideFile).toBeUndefined();
  expect(g.mask).toBeUndefined();
  // a painted part: the mask goes with it
  await app.click('#od-mask-toggle');
  await app.locator('#od-mask').scrollIntoViewIfNeeded();
  const box = await app.locator('#od-mask').boundingBox();
  await app.mouse.move(box.x + box.width * 0.3, box.y + box.height * 0.3);
  await app.mouse.down();
  await app.mouse.move(box.x + box.width * 0.5, box.y + box.height * 0.4, { steps: 5 });
  await app.mouse.up();
  await expect(app.locator('#od-init-note')).toContainText('Only the painted part changes');
  await app.click('#od-mask-toggle');
  await app.click('#od-generate');
  await expect(app.locator('#od-gen-status')).toContainText('of the painted part');
  g = await app.evaluate(() => globalThis.__calls.gens.at(-1));
  expect(g.mask.length).toBeGreaterThan(100);
  expect(g.guideFile).toBeUndefined();
  // a size its encoder lacks is refused with the reason
  await app.selectOption('#od-size', '512');
  await app.selectOption('#od-shape', 'portrait');
  await app.click('#od-generate');
  await expect(app.locator('#od-gen-status')).toContainText('its picture encoder has 512 × 512, 768 × 768 – not 384 × 672');
  await app.selectOption('#od-shape', 'square');
  // following the layout instead: the guide, as before (no paint, no change amount)
  await app.selectOption('#od-turbo-pic', 'guide');
  await expect(app.locator('#od-guide-f')).toBeVisible();
  await expect(app.locator('#od-strength-f')).toBeHidden();
  await expect(app.locator('#od-mask-toggle')).toBeHidden();
  await app.selectOption('#od-size', '768');
  await app.click('#od-generate');
  await expect(app.locator('#od-gen-status')).toContainText("following the guide picture's layout");
  g = await app.evaluate(() => globalThis.__calls.gens.at(-1));
  expect(g).toMatchObject({ kind: 'animaturbo', guideFile: 'anima-guide.bin' });
  expect(g.denoise).toBeUndefined();
  expect(g.mask).toBeUndefined();
});

// decision 494: a listed Anima Turbo model (downloaded in the app) takes the picture encoder on its card too;
// decision 495: one encoder serves every Anima Turbo model on the phone
test('one picture encoder, added on a listed Anima Turbo model\'s card, serves every Anima Turbo model, kept after a reload', async ({ app }) => {
  await app.addInitScript(() => {
    globalThis.__files0 = [{ name: 'anima-turbo-11', bytes: 4305539620, folder: true }, { name: 'anima-turbo-11-low', bytes: 3660000000, folder: true }];
    globalThis.__picks = [{ name: 'enc.bin', bytes: 1.38e7, files: ['enc.bin'], encSizes: ['512x512', '768x768', '576x1024', '1024x1024'] }];
    globalThis.__keepFiles = true;
  });
  await app.addInitScript(fakes);
  await app.addInitScript(() => (globalThis.__ramGb = 11.2));
  await app.reload();
  await app.waitForSelector('body[data-ready="1"]');
  await openOnDevice(app);
  await app.click('#models-sheet .od-tab[data-tab="image"]');
  const row = app.locator('.od-row[data-id="anima-turbo-11"]');
  await expect(row).toContainText('on this phone', { timeout: 10000 });
  const low = app.locator('.od-row[data-id="anima-turbo-11-low"]');
  await expect(low.locator('.od-enc-add')).toHaveText('📂 From a file');
  await expect(low.locator('.od-enc-get')).toHaveText('⬇ Picture encoder · 13 MB');
  await row.locator('.od-enc-add').click();
  // into the shared folder, once; both models start from a picture, at the sizes each makes (no 1024 × 1024 here)
  expect(await app.evaluate(() => globalThis.__calls.imports.filter((x) => x.as === 'enc.bin'))).toEqual([{ folder: 'anima-encoder', as: 'enc.bin' }]);
  await expect(app.locator('#toast')).toContainText('2 Anima Turbo models now start from a picture (512 × 512, 768 × 768, 576 × 1024, 1024 × 1024)');
  await expect(row.locator('.od-enc-add')).toHaveText('🖼 Picture encoder ✓');
  await expect(low.locator('.od-enc-add')).toHaveText('🖼 Picture encoder ✓');
  expect(await row.locator('.od-enc-add').getAttribute('title')).toContain('Starts from a picture at 512 × 512, 768 × 768, 576 × 1024.');
  await app.reload();
  await app.waitForSelector('body[data-ready="1"]');
  await closeStudio(app);
  await openOnDevice(app);
  await app.click('#models-sheet .od-tab[data-tab="image"]');
  await expect(app.locator('.od-row[data-id="anima-turbo-11"] .od-enc-add')).toHaveText('🖼 Picture encoder ✓');
  await expect(app.locator('.od-row[data-id="anima-turbo-11-low"] .od-enc-add')).toHaveText('🖼 Picture encoder ✓');
  await toStudio(app);
  await app.selectOption('#od-img-model', 'anima-turbo-11');
  await expect(app.locator('#od-init-pick')).toHaveText('🖼 Start from a picture');
  const b64 = await app.evaluate(() => {
    const c = document.createElement('canvas');
    c.width = c.height = 700;
    c.getContext('2d').fillRect(0, 0, 700, 700);
    return c.toDataURL('image/png').split(',')[1];
  });
  await app.setInputFiles('#od-init-file', { name: 'start.png', mimeType: 'image/png', buffer: Buffer.from(b64, 'base64') });
  await expect(app.locator('#od-turbo-pic')).toHaveValue('start');
  await app.selectOption('#od-size', '768');
  await app.fill('#od-prompt', '1girl, beach');
  await app.click('#od-generate');
  await expect(app.locator('#od-gen-status')).toContainText('Made 768 × 768');
  const g = await app.evaluate(() => globalThis.__calls.gens.at(-1));
  expect(g).toMatchObject({ kind: 'animaturbo', name: 'anima-turbo-11', denoise: 0.6 });
  expect(g.guideFile).toBeUndefined();
});

// decision 496: the picture encoder as an optional download, from Chronicle's public repository, once for all
test('the picture encoder downloaded once from the card, pinned by its hash, for every Anima Turbo model', async ({ app }) => {
  await app.addInitScript(() => {
    globalThis.__files0 = [{ name: 'anima-turbo-11', bytes: 4305539620, folder: true }, { name: 'anima-turbo-11-low', bytes: 3660000000, folder: true }];
    globalThis.__keepFiles = true;
  });
  await app.addInitScript(fakes);
  await app.addInitScript(() => (globalThis.__ramGb = 11.2));
  await app.reload();
  await app.waitForSelector('body[data-ready="1"]');
  await openOnDevice(app);
  await app.click('#models-sheet .od-tab[data-tab="image"]');
  const row = app.locator('.od-row[data-id="anima-turbo-11"]');
  await expect(row).toContainText('on this phone', { timeout: 10000 });
  // without it: the Studio says where to get it
  await toStudio(app);
  await app.selectOption('#od-img-model', 'anima-turbo-11');
  const b64 = await app.evaluate(() => {
    const c = document.createElement('canvas');
    c.width = c.height = 600;
    c.getContext('2d').fillRect(0, 0, 600, 600);
    return c.toDataURL('image/png').split(',')[1];
  });
  await app.setInputFiles('#od-init-file', { name: 'a.png', mimeType: 'image/png', buffer: Buffer.from(b64, 'base64') });
  await expect(app.locator('#od-init-note')).toContainText('get the picture encoder on the model’s card (13 MB)');
  await closeStudio(app);
  await openOnDevice(app);
  await app.click('#models-sheet .od-tab[data-tab="image"]');
  await row.locator('.od-enc-get').click();
  await expect(app.locator('#toast')).toContainText('2 Anima Turbo models now start from a picture');
  const dl = await app.evaluate(() => globalThis.__calls.downloads.filter((d) => /encoder/.test(d.url || '')));
  expect(dl).toHaveLength(1);
  expect(dl[0]).toMatchObject({ url: 'https://github.com/amon28/chronicle-harness/releases/download/anima-encoder-v1/anima-turbo-picture-encoder-8elite.bin', name: 'anima-encoder.bin', size: 13799424, sha256: '2c868c2540d24ebcfb2b8829f1356724fd63a147b354df63f40dbb53199c9a0d' });
  await expect(row.locator('.od-enc-add')).toHaveText('🖼 Picture encoder ✓');
  await expect(app.locator('.od-row[data-id="anima-turbo-11-low"] .od-enc-add')).toHaveText('🖼 Picture encoder ✓');
  // kept after a reload, found on the phone
  await app.reload();
  await app.waitForSelector('body[data-ready="1"]');
  await closeStudio(app);
  await openOnDevice(app);
  await app.click('#models-sheet .od-tab[data-tab="image"]');
  await expect(app.locator('.od-row[data-id="anima-turbo-11"] .od-enc-add')).toHaveText('🖼 Picture encoder ✓');
  await toStudio(app);
  await app.selectOption('#od-img-model', 'anima-turbo-11');
  await app.setInputFiles('#od-init-file', { name: 'a.png', mimeType: 'image/png', buffer: Buffer.from(b64, 'base64') });
  await expect(app.locator('#od-turbo-pic')).toHaveValue('start');
  await app.selectOption('#od-size', '768');
  await app.fill('#od-prompt', '1girl, snow');
  await app.click('#od-generate');
  await expect(app.locator('#od-gen-status')).toContainText('Made 768 × 768');
  const g = await app.evaluate(() => globalThis.__calls.gens.at(-1));
  expect(g).toMatchObject({ kind: 'animaturbo', denoise: 0.6 });
  expect(g.guideFile).toBeUndefined();
  // not fetched again after the reload (the record starts afresh with the page)
  expect(await app.evaluate(() => globalThis.__calls.downloads.filter((d) => /encoder/.test(d.url || '')).length)).toBe(0);
});

// decision 324: Anima Turbo v1.1 on the app's own engine – its six sizes, Euler or Euler a, no CFG, no start picture
test('Anima Turbo: its sizes, its samplers, its CFG, no start picture, and the engine asked for kind animaturbo', async ({ app }) => {
  await app.addInitScript(() => (globalThis.__files0 = [{ name: 'anima-turbo-11', bytes: 4305539620, folder: true }, { name: 'anima-wai-turbo', bytes: 5734000000, folder: true }]));
  await app.addInitScript(fakes);
  await app.addInitScript(() => (globalThis.__ramGb = 11.2));
  await app.reload();
  await app.waitForSelector('body[data-ready="1"]');
  await openOnDevice(app);
  await app.click('#models-sheet .od-tab[data-tab="image"]');
  const row = app.locator('.od-row[data-id="anima-turbo-11"]');
  await expect(row).toContainText('on this phone', { timeout: 10000 });
  await expect(app.locator('.od-row[data-id="anima-turbo-11-low"]')).toContainText('Anima Turbo v1.1 · Low memory');
  await toStudio(app);
  await app.selectOption('#od-img-model', 'anima-turbo-11');
  await expect(app.locator('#od-size option')).toHaveText(['Larger (768)', 'Large (512)']);
  // decision 362: its own engine's samplers, the newer ComfyUI ones among them – and only those
  await expect(app.locator('#od-sampler option')).toHaveText(['DPM++ 2M (sharp, the default)', 'Euler (simple, steady)', 'Euler a (softer, more varied)', 'ER-SDE (detailed, the newer one)', 'Res multistep (clean in few steps)']);
  await expect(app.locator('#od-sampler')).toHaveValue('euler');
  // the picker is titled with the sampler's own label, not the CFG one before it
  await app.click('#od-sampler');
  await expect(app.locator('#pick-title')).toHaveText('Sampler');
  await app.locator('#pick-list .pick-item', { hasText: 'ER-SDE' }).click();
  await expect(app.locator('#od-sampler')).toHaveValue('er_sde');
  // decision 365: CFG can be changed, from the 1 it was made for; what it does is said
  await expect(app.locator('#od-cfg')).toBeEnabled();
  await expect(app.locator('#od-cfg-val')).toHaveText('1');
  await expect(app.locator('#od-cfg-note')).toContainText('made for 1');
  // decision 359: a picture is a guide to follow, not a start
  await expect(app.locator('#od-init-pick')).toHaveText('🖼 Follow a picture’s layout');
  // decision 346: the step counts it was made for, 8 by default; decision 541: any from 1 to 32, its own named
  await expect(app.locator('#od-steps option')).toHaveCount(32);
  await expect(app.locator('#od-steps option[value="8"]')).toHaveText('Standard (8 steps, as it was made)');
  await expect(app.locator('#od-steps option[value="24"]')).toHaveText('Finest (24 steps)');
  await expect(app.locator('#od-steps option[value="13"]')).toHaveText('13 steps');
  await expect(app.locator('#od-steps')).toHaveValue('8');
  // decision 541: the noise schedules its engine has, Simple (as it was made) by default – not sent when Simple
  await expect(app.locator('#od-schedule-f')).toBeVisible();
  await expect(app.locator('#od-schedule option')).toHaveText(['Simple (as it was made)', 'Normal', 'SGM Uniform', 'Karras', 'Exponential', 'Beta']);
  await expect(app.locator('#od-schedule')).toHaveValue('simple');
  await app.selectOption('#od-shape', 'portrait');
  await app.selectOption('#od-size', '512');
  await app.fill('#od-prompt', '1girl, rain, city lights');
  await app.click('#od-generate');
  await expect(app.locator('#od-gen-status')).toContainText('Made 384 × 672');
  // where the time went: the prompt, loading the drawing model, the steps, the decoder
  await expect(app.locator('#od-gen-status')).toContainText('(prompt 0.6 s · loading 4.1 s · drawing 14.9 s · decoding 0.1 s)');
  expect(await app.evaluate(() => globalThis.__calls.gens.at(-1))).toMatchObject({ kind: 'animaturbo', name: 'anima-turbo-11', width: 384, height: 672, steps: 8, cfg: 1, scheduler: 'er_sde' });
  expect(await app.evaluate(() => 'schedule' in globalThis.__calls.gens.at(-1))).toBe(false);
  await expect(app.locator('#od-gen-status')).toContainText('ER-SDE');
  // decision 541: 13 steps on the Beta schedule – sent, said, and kept for this model
  await app.selectOption('#od-steps', '13');
  await app.selectOption('#od-schedule', 'beta');
  await app.click('#od-generate');
  await expect.poll(() => app.evaluate(() => globalThis.__calls.gens.at(-1).steps)).toBe(13);
  expect(await app.evaluate(() => globalThis.__calls.gens.at(-1))).toMatchObject({ schedule: 'beta', scheduler: 'er_sde' });
  await expect(app.locator('#od-gen-status')).toContainText('· 13 steps ·');
  await expect(app.locator('#od-gen-status')).toContainText('ER-SDE · Beta schedule');
  await app.selectOption('#od-schedule', 'simple');
  // 4 steps: asked for, and kept for next time; the drawing model already loaded is not mentioned
  await app.selectOption('#od-steps', '4');
  await app.click('#od-generate');
  await expect(app.locator('#od-gen-status')).toContainText('(prompt 0.6 s · drawing 14.9 s · decoding 0.1 s)');
  expect(await app.evaluate(() => globalThis.__calls.gens.at(-1).steps)).toBe(4);
  // another model: its own step choices (a listed Anima's 12 to 6 – decision 355); Turbo again: its own, with the 4 kept
  await app.selectOption('#od-img-model', 'anima-wai-turbo');
  await expect(app.locator('#od-steps option', { hasText: 'Finer (12 steps)' })).toHaveCount(1);
  await expect(app.locator('#od-steps option', { hasText: 'Fastest (4 steps)' })).toHaveCount(0);
  await expect(app.locator('#od-steps option', { hasText: 'Fastest (6 steps)' })).toHaveCount(1);
  await expect(app.locator('#od-steps')).toHaveValue('10');
  await app.selectOption('#od-img-model', 'anima-turbo-11');
  await expect(app.locator('#od-steps')).toHaveValue('4');
  await app.selectOption('#od-steps', '8');
  // the 768 class, landscape, with Euler a
  await app.selectOption('#od-shape', 'landscape');
  await app.selectOption('#od-size', '768');
  await app.selectOption('#od-sampler', 'euler_a');
  await app.click('#od-generate');
  await expect(app.locator('#od-gen-status')).toContainText('Made 1024 × 576');
  expect(await app.evaluate(() => globalThis.__calls.gens.at(-1))).toMatchObject({ kind: 'animaturbo', width: 1024, height: 576, scheduler: 'euler_a', cfg: 1 });
  // decision 365: CFG 2.5 goes to the engine with what to leave out, and is kept for this model
  await app.fill('#od-negative', 'blurry, extra fingers');
  await app.locator('#od-cfg').fill('2.5');
  await app.locator('#od-cfg').dispatchEvent('change');
  await expect(app.locator('#od-cfg-note')).toContainText('about twice as long');
  await app.click('#od-generate');
  await expect(app.locator('#od-gen-status')).toContainText('CFG 2.5');
  expect(await app.evaluate(() => globalThis.__calls.gens.at(-1))).toMatchObject({ kind: 'animaturbo', cfg: 2.5, negative: 'blurry, extra fingers' });
  expect(await app.evaluate(() => 'cfgSteps' in globalThis.__calls.gens.at(-1))).toBe(false); // all the steps: the default
  // decision 372: CFG on the first steps only – 6 of 8, then 4 of 8, kept for this model
  await expect(app.locator('#od-cfg-part-f')).toBeVisible();
  await app.selectOption('#od-cfg-part', '0.75');
  await app.click('#od-generate');
  await expect(app.locator('#od-gen-status')).toContainText('CFG 2.5 on the first 6 ·');
  expect(await app.evaluate(() => globalThis.__calls.gens.at(-1))).toMatchObject({ kind: 'animaturbo', cfg: 2.5, steps: 8, cfgSteps: 6 });
  await app.selectOption('#od-cfg-part', '0.5');
  await app.click('#od-generate');
  await expect(app.locator('#od-gen-status')).toContainText('CFG 2.5 on the first 4 ·');
  expect(await app.evaluate(() => globalThis.__calls.gens.at(-1).cfgSteps)).toBe(4);
  await app.selectOption('#od-img-model', 'anima-wai-turbo');
  await expect(app.locator('#od-cfg-note')).toBeHidden();
  await expect(app.locator('#od-cfg-part-f')).toBeHidden();
  await app.selectOption('#od-img-model', 'anima-turbo-11');
  await expect(app.locator('#od-cfg-val')).toHaveText('2.5');
  await expect(app.locator('#od-cfg-part')).toHaveValue('0.5');
  // CFG 1: nothing to cut, and the choice is not shown
  await app.locator('#od-cfg').fill('1');
  await expect(app.locator('#od-cfg-part-f')).toBeHidden();
});

// decision 361: making pictures has a page of its own, away from the list of models
test('the Image Studio: from Settings › App, empty until a model is here, and to the models and back', async ({ app }) => {
  await app.addInitScript(fakes);
  await app.reload();
  await app.waitForSelector('body[data-ready="1"]');
  await app.click('#menu-btn');
  await app.click('#open-settings');
  await app.click('#open-studio');
  await expect(app.locator('#studio-sheet')).toHaveClass(/open/);
  await expect(app.locator('#studio-sheet h2')).toHaveText('🎨 Image Studio');
  // no image model yet: a friendly empty page with the way to one
  await expect(app.locator('#studio-empty')).toBeVisible();
  await expect(app.locator('#od-imagine')).toBeHidden();
  await app.click('#studio-get-model');
  await expect(app.locator('#studio-sheet')).not.toHaveClass(/open/);
  await expect(app.locator('#models-sheet')).toHaveClass(/open/);
  await expect(app.locator('#od-image')).toBeVisible(); // straight to the Image tab
  // the model list has no picture-making left in it: one way to the studio, which says what it makes with
  await expect(app.locator('#models-sheet #od-prompt')).toHaveCount(0);
  await expect(app.locator('#od-studio-sum')).toContainText('Download an image model below first');
  await app.locator('.od-row[data-id="sd-anythingv5"] .od-acts .ghost-btn').click();
  await expect(app.locator('#od-studio-sum')).toContainText('Make pictures with Anything V5', { timeout: 5000 });
  await app.click('#od-studio-open');
  await expect(app.locator('#models-sheet')).not.toHaveClass(/open/);
  await expect(app.locator('#studio-empty')).toBeHidden();
  await expect(app.locator('#od-imagine')).toBeVisible();
  await expect(app.locator('#od-img-model')).toHaveValue('sd-anythingv5');
  // the studio's settings are folded away until wanted
  await expect(app.locator('#od-stride')).toBeHidden();
  await app.click('#studio-sheet .studio-more summary');
  await expect(app.locator('#od-stride')).toBeVisible();
  // Generate stays in reach while the page scrolls
  await expect(app.locator('.studio-go')).toHaveCSS('position', 'sticky');
  await app.fill('#od-prompt', 'a paper boat on a pond');
  await app.click('#od-generate');
  await expect(app.locator('#od-gen-status')).toContainText('seed');
  await app.click('#studio-models');
  await expect(app.locator('#models-sheet')).toHaveClass(/open/);
  await expect(app.locator('#od-image')).toBeVisible();
});

// decision 366: a prompt with its settings saved under a name, put back later, replaced and deleted
test('saved prompts: save the prompt and settings, put them back, replace by name, delete', async ({ app }) => {
  await app.addInitScript(() => (globalThis.__files0 = [{ name: 'anima-turbo-11', bytes: 4305539620, folder: true }, { name: 'anima-wai-turbo', bytes: 5734000000, folder: true }]));
  await app.addInitScript(fakes);
  await app.addInitScript(() => (globalThis.__ramGb = 11.2));
  await app.reload();
  await app.waitForSelector('body[data-ready="1"]');
  await openOnDevice(app);
  await app.click('#models-sheet .od-tab[data-tab="image"]');
  await expect(app.locator('.od-row[data-id="anima-turbo-11"]')).toContainText('on this phone', { timeout: 10000 });
  await toStudio(app);
  await app.selectOption('#od-img-model', 'anima-turbo-11');
  await app.fill('#od-prompt', '1girl, rain, city lights');
  await app.fill('#od-negative', 'blurry');
  await app.selectOption('#od-steps', '16');
  await app.selectOption('#od-sampler', 'er_sde');
  await app.locator('#od-cfg').fill('2');
  await app.locator('#od-cfg').dispatchEvent('change');
  await app.selectOption('#od-shape', 'portrait');
  await app.selectOption('#od-size', '512');
  await app.fill('#od-seed', '42');
  // nothing saved yet
  await app.click('#od-tpl-open');
  await expect(app.locator('#od-tpl-empty')).toBeVisible();
  await app.click('#od-tpl-save');
  await expect(app.locator('#text-input')).toHaveValue('1girl, rain, city lights');
  await app.fill('#text-input', 'Rainy city');
  await app.click('#text-ok');
  await expect(app.locator('#toast')).toContainText('Saved “Rainy city”');
  await expect(app.locator('#od-tpl-list .tpl-name')).toHaveText(['Rainy city']);
  await expect(app.locator('#od-tpl-list .tpl-meta')).toHaveText('Anima Turbo v1.1 · 384 × 672 · 16 steps · CFG 2 · ER-SDE · seed 42');
  await app.evaluate(() => document.querySelector('#od-tpl-sheet.open [data-close]')?.click());
  // everything changed, another model too; the saved prompt puts it all back
  await app.selectOption('#od-img-model', 'anima-wai-turbo');
  await app.fill('#od-prompt', 'a cat');
  await app.fill('#od-negative', '');
  await app.fill('#od-seed', '');
  await app.click('#od-tpl-open');
  await app.locator('#od-tpl-list .tpl-use', { hasText: 'Rainy city' }).click();
  await expect(app.locator('#od-tpl-sheet')).not.toHaveClass(/open/);
  await expect(app.locator('#od-img-model')).toHaveValue('anima-turbo-11');
  await expect(app.locator('#od-prompt')).toHaveValue('1girl, rain, city lights');
  await expect(app.locator('#od-negative')).toHaveValue('blurry');
  await expect(app.locator('#od-seed')).toHaveValue('42');
  await expect(app.locator('#od-steps')).toHaveValue('16');
  await expect(app.locator('#od-sampler')).toHaveValue('er_sde');
  await expect(app.locator('#od-cfg-val')).toHaveText('2');
  await expect(app.locator('#od-shape')).toHaveValue('portrait');
  await expect(app.locator('#od-size')).toHaveValue('512');
  await app.click('#od-generate');
  await expect(app.locator('#od-gen-status')).toContainText('Made 384 × 672');
  expect(await app.evaluate(() => globalThis.__calls.gens.at(-1))).toMatchObject({ kind: 'animaturbo', steps: 16, cfg: 2, scheduler: 'er_sde', seed: 42, negative: 'blurry', width: 384, height: 672 });
  // the same name again replaces it (asked first), with the picture just made as its thumbnail; kept after a restart
  await app.selectOption('#od-steps', '24');
  await app.click('#od-tpl-open');
  await app.click('#od-tpl-save');
  await app.fill('#text-input', 'rainy CITY');
  await app.click('#text-ok');
  await app.locator('#choose-list .menu-item', { hasText: 'Replace' }).click();
  await expect(app.locator('#toast')).toContainText('Replaced “rainy CITY”');
  await expect(app.locator('#od-tpl-list .tpl-row')).toHaveCount(1);
  await expect(app.locator('#od-tpl-list .tpl-meta')).toContainText('24 steps');
  await expect(app.locator('#od-tpl-list .tpl-pic img')).toHaveAttribute('src', /^data:image\/jpeg;base64,/);
  await app.waitForTimeout(700);
  await app.reload();
  await app.waitForSelector('body[data-ready="1"]');
  await openOnDevice(app);
  await app.click('#models-sheet .od-tab[data-tab="image"]');
  await toStudio(app);
  await app.click('#od-tpl-open');
  await expect(app.locator('#od-tpl-list .tpl-name')).toHaveText(['rainy CITY']);
  // deleted, after asking
  await app.locator('#od-tpl-list .tpl-del').click();
  await app.locator('#choose-list .menu-item', { hasText: 'Delete' }).click();
  await expect(app.locator('#od-tpl-list .tpl-row')).toHaveCount(0);
  await expect(app.locator('#od-tpl-empty')).toBeVisible();
});

// decision 369: LoRAs for an Anima Turbo build with slot graphs – added from the phone, used at a strength, only at its sizes
test('Anima Turbo LoRAs: added to the phone, used at a strength at the size with slots, taken off, kept with saved settings', async ({ app }) => {
  await app.addInitScript(() => {
    globalThis.__picks = [{
      name: 'nova-lora.zip', bytes: 2.4e9,
      files: ['part0.bin', 'part1.bin', 'part2.bin', 'part3.bin', 'text.bin', 'dec.bin', 'qwen_embed_q8.raw', 't5_embed_f16.raw', 'qwen_tokenizer.json', 't5_tokenizer.json'],
      sizes: ['512x512', '768x768'], loraSizes: ['768x768'],
    }];
    globalThis.__loraPicks = [{ file: 'wuklamat.safetensors', bytes: 22e6, layers: 280, rank: 8, triggers: ['zzzwuk', 'zzzwukalt'], tags: ['dark skin', 'cat ears'] }, { file: 'sdxl-style.safetensors', bytes: 9e6, why: 'it has nothing for Anima’s drawing layers – a LoRA for another model?' }];
    globalThis.__keepFiles = true;
  });
  await app.addInitScript(fakes);
  await app.addInitScript(() => (globalThis.__ramGb = 11.2));
  await app.reload();
  await app.waitForSelector('body[data-ready="1"]');
  await openOnDevice(app);
  await app.click('#models-sheet .od-tab[data-tab="image"]');
  await app.click('#od-own-zip');
  const form = app.locator('#od-own-form');
  await form.locator('.od-own-name').fill('Nova LoRA');
  await form.locator('.od-own-pick').click();
  await expect(app.locator('#toast')).toContainText('Nova LoRA is on this phone');
  const id = await app.locator('#od-own-list .od-row', { hasText: 'Nova LoRA' }).getAttribute('data-id');
  await toStudio(app);
  await studioSettings(app);
  await app.selectOption('#od-img-model', id);
  await app.selectOption('#od-shape', 'square');
  await app.selectOption('#od-size', '768');
  const sec = app.locator('#od-lora-sec');
  await expect(sec).toBeVisible();
  await expect(app.locator('#od-lora-note')).toContainText('Add a LoRA file');
  // the library: empty, then one added (and put in use), then one the phone cannot use
  await app.click('#od-lora-add');
  await expect(app.locator('#od-lora-empty')).toBeVisible();
  await app.click('#od-lora-import');
  await expect(app.locator('#od-lora-status')).toContainText('wuklamat added: rank 8, 280 layers. Trigger words: zzzwuk, zzzwukalt');
  // decision 543: a card – its triggers under its name, Use with the strength in use
  await expect(app.locator('#od-lora-lib .od-lora-trig')).toHaveText('Triggers: zzzwuk, zzzwukalt');
  await expect(app.locator('#od-lora-lib .od-lora-item')).toHaveCount(1);
  await expect(app.locator('#od-lora-lib .od-lora-use')).toHaveText(/^✓ In use · [\d.]+$/);
  await app.click('#od-lora-import');
  await expect(app.locator('#od-lora-status')).toContainText('a LoRA for another model');
  await expect(app.locator('#od-lora-lib .od-lora-item')).toHaveCount(1);
  await app.evaluate(() => document.querySelector('#od-lora-sheet.open [data-close]')?.click());
  // in use at 0.8
  await expect(app.locator('#od-lora-list .od-lora')).toHaveCount(1);
  await expect(app.locator('#od-lora-list .od-lora-name')).toHaveText('wuklamat');
  await app.locator('#od-lora-list input[type=range]').evaluate((r) => {
    r.value = '0.8';
    r.dispatchEvent(new Event('input'));
    r.dispatchEvent(new Event('change'));
  });
  await expect(app.locator('#od-lora-list .od-lora-val')).toHaveText('0.8');
  // decision 370: its trigger words (and, folded, the tags it was trained with) go into the prompt with a tap, once
  await app.fill('#od-prompt', '1girl');
  await expect(app.locator('#od-lora-list .od-lora-word.trig')).toHaveText(['zzzwuk', 'zzzwukalt']);
  await app.locator('#od-lora-list .od-lora-word.trig', { hasText: 'zzzwukalt' }).click();
  await expect(app.locator('#od-prompt')).toHaveValue('1girl, zzzwukalt');
  await app.locator('#od-lora-list .od-lora-word.trig', { hasText: 'zzzwukalt' }).click();
  await expect(app.locator('#toast')).toContainText('in the prompt already');
  await app.locator('#od-lora-list .od-lora-tags summary').click();
  await app.locator('#od-lora-list .od-lora-word.tag', { hasText: 'cat ears' }).click();
  await expect(app.locator('#od-prompt')).toHaveValue('1girl, zzzwukalt, cat ears');
  // typed words take the file's place; emptied, the file's come back
  await app.click('#od-lora-list .od-lora-edit');
  await app.fill('#text-input', 'wuk desert, , wuk desert, sand');
  await app.click('#text-ok');
  await expect(app.locator('#od-lora-list .od-lora-word.trig')).toHaveText(['wuk desert', 'sand']);
  await expect(app.locator('#od-lora-list .od-lora-wlabel').first()).toHaveText('Your words:');
  await app.click('#od-lora-list .od-lora-edit');
  await expect(app.locator('#text-input')).toHaveValue('wuk desert, sand');
  await app.fill('#text-input', '');
  await app.click('#text-ok');
  await expect(app.locator('#od-lora-list .od-lora-word.trig')).toHaveText(['zzzwuk', 'zzzwukalt']);
  await app.fill('#od-prompt', 'wuklamat, 1girl, desert city');
  await app.click('#od-generate');
  await expect(app.locator('#od-gen-status')).toContainText('Made 768 × 768');
  await expect(app.locator('#od-gen-status')).toContainText('LoRA wuklamat 0.8 (280 layers)');
  expect(await app.evaluate(() => globalThis.__calls.gens.at(-1))).toMatchObject({ kind: 'animaturbo', width: 768, height: 768, loras: [{ file: 'wuklamat.safetensors', strength: 0.8 }] });
  // 512 has no slot graph in this build: said, and a picture is not made with the LoRA quietly left out
  await app.selectOption('#od-size', '512');
  await expect(app.locator('#od-lora-note')).toContainText('Nova LoRA takes LoRAs at 768 × 768 only');
  const before = await app.evaluate(() => globalThis.__calls.gens.length);
  await app.click('#od-generate');
  await expect(app.locator('#od-gen-status')).toContainText('LoRAs: Nova LoRA takes LoRAs at 768 × 768 only');
  expect(await app.evaluate(() => globalThis.__calls.gens.length)).toBe(before);
  // saved with the prompt, taken off, put back from the saved prompt
  await app.selectOption('#od-size', '768');
  await app.click('#od-tpl-open');
  await app.click('#od-tpl-save');
  await app.fill('#text-input', 'Wuk desert');
  await app.click('#text-ok');
  await expect(app.locator('#od-tpl-list .tpl-name')).toHaveText(['Wuk desert']);
  await app.evaluate(() => document.querySelector('#od-tpl-sheet.open [data-close]')?.click());
  await app.click('#od-lora-list .od-lora-off');
  await expect(app.locator('#od-lora-list .od-lora')).toHaveCount(0);
  await app.click('#od-generate');
  await expect(app.locator('#od-gen-status')).toContainText('Made 768 × 768');
  expect(await app.evaluate(() => globalThis.__calls.gens.at(-1).loras)).toBeUndefined();
  // a prompt saved with none: putting it back takes the picks off (made with none is not the same as from before LoRAs)
  await app.click('#od-tpl-open');
  await app.click('#od-tpl-save');
  await app.fill('#text-input', 'Plain desert');
  await app.click('#text-ok');
  await expect(app.locator('#od-tpl-list .tpl-name', { hasText: 'Plain desert' })).toHaveCount(1);
  await app.evaluate(() => document.querySelector('#od-tpl-sheet.open [data-close]')?.click());
  await app.click('#od-tpl-open');
  await app.locator('#od-tpl-list .tpl-use', { hasText: 'Wuk desert' }).click();
  await expect(app.locator('#od-lora-list .od-lora-name')).toHaveText('wuklamat');
  await expect(app.locator('#od-lora-list .od-lora-val')).toHaveText('0.8');
  await app.click('#od-tpl-open');
  await app.locator('#od-tpl-list .tpl-use', { hasText: 'Plain desert' }).click();
  await expect(app.locator('#od-lora-list .od-lora')).toHaveCount(0);
});

// decision 482: the LoRA manager – each file looked up on Civitai by its SHA-256: its name, base model, trigger words,
// example pictures (a blurred one shown on a tap) and their prompt; one not there says so; the fingerprint is kept
test.describe('LoRA manager (decision 482)', () => {
test.use({ appSettings: { prefs: { tools: true } } });
test('LoRA manager: looked up on Civitai by fingerprint – names, base model, trigger words, examples and their prompt', async ({ app, request }) => {
  const A = 'a'.repeat(64);
  const B = 'b'.repeat(64);
  await app.addInitScript(({ A, B }) => {
    globalThis.__picks = [{ name: 'nova-lora.zip', bytes: 2.4e9, files: ['part0.bin', 'part1.bin', 'part2.bin', 'part3.bin', 'text.bin', 'dec.bin', 'qwen_embed_q8.raw', 't5_embed_f16.raw', 'qwen_tokenizer.json', 't5_tokenizer.json'], sizes: ['768x768'], loraSizes: ['768x768'] }];
    globalThis.__loras = [
      { file: 'colorfix.safetensors', bytes: 22e6, mtime: 1000, layers: 280, rank: 8, format: 'kohya', triggers: ['fromfile'] },
      { file: 'homemade.safetensors', bytes: 9e6, mtime: 2000, layers: 280, rank: 4, format: 'kohya' },
    ];
    globalThis.__loraSha = { 'colorfix.safetensors': A, 'homemade.safetensors': B };
    globalThis.__keepFiles = true;
    globalThis.__civAsked = [];
    globalThis.__ocmCivitaiGet = async (url) => {
      globalThis.__civAsked.push(url);
      if (url.endsWith(A))
        return {
          status: 200,
          body: JSON.stringify({
            id: 11, modelId: 22, name: 'v1.0', baseModel: 'Anima', trainedWords: ['colorfix, vivid colors'], model: { name: 'Anima Colorfix', type: 'LORA' },
            images: [
              { url: 'https://image.civitai.com/x/one/original=true/1.jpeg', nsfwLevel: 1, type: 'image', width: 832, height: 1216, meta: { prompt: '1girl, colorfix, vivid colors, sunset', negativePrompt: 'lowres', steps: 8, cfgScale: 1, sampler: 'euler', seed: 7 } },
              { url: 'https://image.civitai.com/x/two/original=true/2.jpeg', nsfwLevel: 8, type: 'image', meta: { prompt: 'second' } },
            ],
          }),
        };
      // decision 483: the model's page – its tags, description and the strength its author suggests
      if (url.endsWith('/api/v1/models/22')) return { status: 200, body: JSON.stringify({ id: 22, tags: ['style', 'anime'], description: '<p>Fixes <b>washed-out</b> colors.</p><p>Recommended weight: 0.8-1</p>' }) };
      return { status: 404, body: '{"error":"Model not found"}' };
    };
  }, { A, B });
  await app.addInitScript(fakes);
  await app.reload();
  await app.waitForSelector('body[data-ready="1"]');
  await openOnDevice(app);
  await app.click('#models-sheet .od-tab[data-tab="image"]');
  await app.click('#od-own-zip');
  const form = app.locator('#od-own-form');
  await form.locator('.od-own-name').fill('Nova LoRA');
  await form.locator('.od-own-pick').click();
  await expect(app.locator('#toast')).toContainText('Nova LoRA is on this phone');
  const id = await app.locator('#od-own-list .od-row', { hasText: 'Nova LoRA' }).getAttribute('data-id');
  await toStudio(app);
  await studioSettings(app);
  await app.selectOption('#od-img-model', id);
  await app.selectOption('#od-shape', 'square');
  await app.selectOption('#od-size', '768');
  await app.click('#od-lora-add');
  const items = app.locator('#od-lora-lib .od-lora-item');
  await expect(items).toHaveCount(2);
  // decision 543: cards closed – a plain mark for a picture, nothing of Civitai's until ⌄ opens one
  await expect(items.first().locator('.od-lora-thumb')).toHaveText('🧩');
  await expect(items.first().locator('.od-lora-details')).toBeHidden();
  await expect(items.first().locator('.od-lora-more')).toHaveAttribute('aria-expanded', 'false');
  await items.first().locator('.od-lora-more').click();
  await expect(items.first().locator('.od-lora-more')).toHaveAttribute('aria-expanded', 'true');
  await expect(items.first().locator('.od-lora-details')).toBeVisible();
  await expect(items.first().locator('.od-lora-file')).toHaveText('colorfix.safetensors');
  await expect(items.first().locator('.od-lora-yours .od-lora-edit')).toHaveText('✎ Type them');
  await items.nth(1).locator('.od-lora-more').click();
  await expect(items.first().locator('.od-lora-civ-ask')).toHaveText('🔎 Look up on Civitai');
  // decision 489: the button says how many are new
  await expect(app.locator('#od-lora-civ-all')).toHaveText('🔎 Look up 2 new on Civitai');
  // nothing is sent until asked
  expect(await app.evaluate(() => globalThis.__civAsked.length)).toBe(0);
  await app.click('#od-lora-civ-all');
  await expect(app.locator('#od-lora-status')).toContainText('Found 1 on Civitai · 1 not there');
  const civ = items.first().locator('.od-lora-civ');
  await expect(civ.locator('.od-lora-civ-head b')).toHaveText('Anima Colorfix · v1.0');
  await expect(civ.locator('.od-lora-civ-base')).toHaveText('Base model: Anima');
  await expect(civ.locator('.od-lora-civ-facts')).toHaveText('style, anime · strength 0.8–1 suggested');
  await expect(civ.locator('.od-lora-civ-about')).toHaveText('Fixes washed-out colors. Recommended weight: 0.8-1');
  await expect(civ.locator('.od-lora-word.trig')).toHaveText(['colorfix', 'vivid colors']);
  await expect(civ.locator('img')).toHaveAttribute('src', 'https://image.civitai.com/x/one/width=450/1.jpeg');
  await expect(civ.locator('figcaption')).toHaveText('1/2 · 8 steps · CFG 1 · euler · seed 7');
  // the card's own picture is its first example; the cards stayed open when drawn again
  await expect(items.first().locator('.od-lora-thumb img')).toHaveAttribute('src', 'https://image.civitai.com/x/one/width=450/1.jpeg');
  await expect(items.first().locator('.od-lora-thumb')).not.toHaveClass(/blur/);
  // decision 540: a long name and an unbroken word stay inside the screen – the card, and its picture with it
  await app.evaluate(() => {
    const it = document.querySelector('#od-lora-lib .od-lora-item');
    it.querySelector('.od-lora-name').textContent = 'Very_Long_LoRA_Name_With_No_Spaces_'.repeat(5) + 'v2.safetensors';
    it.querySelector('.od-lora-civ-head b').textContent = 'AnUnbrokenModelTitleThatGoesOnAndOn'.repeat(3);
    it.querySelector('.od-lora-civ-facts').textContent = 'https://civitai.com/models/' + 'x'.repeat(200);
  });
  const wider = await app.evaluate(() => [...document.querySelectorAll('#od-lora-lib .od-lora-item, #od-lora-lib .od-lora-item *')].filter((e) => e.getBoundingClientRect().right > window.innerWidth + 1).map((e) => e.className || e.tagName));
  expect(wider).toEqual([]);
  await expect(items.nth(1).locator('.od-lora-civ-none')).toContainText('Not on Civitai');
  // looked up, found or not: nothing left for Look up all (the one not on Civitai has its own Look again)
  await expect(app.locator('#od-lora-civ-all')).toHaveText('✓ All looked up on Civitai');
  await expect(app.locator('#od-lora-civ-all')).toBeDisabled();
  // decision 555: the search finds a LoRA by its Civitai trigger words, name or the words the file holds; none says so
  const search = app.locator('#od-lora-search');
  await expect(search).toBeVisible();
  await search.fill('VIVID');
  await expect(items).toHaveCount(1);
  await expect(items.first().locator('.od-lora-name')).toHaveText('colorfix');
  await search.fill('fromfile color');
  await expect(items).toHaveCount(1);
  await search.fill('nothing-like-it');
  await expect(items).toHaveCount(0);
  await expect(app.locator('#od-lora-lib .od-lora-nomatch')).toHaveText('No LoRA here matches “nothing-like-it”.');
  await search.fill('');
  await expect(items).toHaveCount(2);
  // the second example is an adult one: blurred until tapped
  await civ.locator('img').click();
  await expect(civ.locator('figure')).toHaveClass(/blur/);
  await civ.locator('img').click();
  await expect(civ.locator('figure')).not.toHaveClass(/blur/);
  await civ.locator('img').click(); // back to the first
  // decision 540: the blur is a switch (on, as before), kept in the settings
  await expect(app.locator('#od-lora-blur')).toBeChecked();
  await app.locator('#od-lora-blur').uncheck();
  expect(await app.evaluate(() => new Promise((res) => { const r = indexedDB.open('chronicle'); r.onsuccess = () => { const q = r.result.transaction('kv').objectStore('kv').get('settings'); q.onsuccess = () => res(q.result.prefs.loraBlur); }; }))).toBe(false);
  await app.locator('#od-lora-blur').check();
  await civ.locator('.od-lora-civ-prompt').click();
  await expect(app.locator('#od-prompt')).toHaveValue('1girl, colorfix, vivid colors, sunset');
  await expect(app.locator('#od-negative')).toHaveValue('lowres');
  // in use: the Studio shows Civitai's words (over what the file says)
  await items.first().locator('.od-lora-use').click();
  await app.evaluate(() => document.querySelector('#od-lora-sheet.open [data-close]')?.click());
  await expect(app.locator('#od-lora-list .od-lora-wlabel').first()).toHaveText('Civitai trigger words:');
  await expect(app.locator('#od-lora-list .od-lora-word.trig')).toHaveText(['colorfix', 'vivid colors']);
  // the fingerprint is kept: looked up again, the file is not read again
  await app.click('#od-lora-add');
  await items.nth(1).locator('.od-lora-civ-ask').click();
  await expect(app.locator('#toast')).toContainText('homemade is not on Civitai');
  expect(await app.evaluate(() => globalThis.__calls.hashes)).toEqual(['colorfix.safetensors', 'homemade.safetensors']);
  expect(await app.evaluate(() => globalThis.__civAsked.map((u) => u.split('/').pop().slice(0, 4)))).toEqual(['aaaa', '22', 'bbbb', 'bbbb']);
  // decision 489: a LoRA added is looked up at once – only it
  await app.evaluate((A) => {
    globalThis.__loraPicks = [{ file: 'colorfix-copy.safetensors', bytes: 23e6, layers: 280, rank: 8 }];
    globalThis.__loraSha['colorfix-copy.safetensors'] = A;
  }, A);
  await app.click('#od-lora-import');
  await expect(app.locator('#od-lora-status')).toContainText('colorfix-copy added', { timeout: 10000 });
  await expect(app.locator('#od-lora-status')).toContainText('On Civitai: Anima Colorfix · v1.0');
  const copy = app.locator('#od-lora-lib .od-lora-item', { hasText: 'colorfix-copy' });
  await expect(copy.locator('.od-lora-thumb img')).toHaveAttribute('src', 'https://image.civitai.com/x/one/width=450/1.jpeg');
  await copy.locator('.od-lora-more').click();
  await expect(copy.locator('.od-lora-civ-head b')).toHaveText('Anima Colorfix · v1.0');
  expect((await app.evaluate(() => globalThis.__calls.hashes)).slice(2)).toEqual(['colorfix-copy.safetensors']);
  await expect(app.locator('#od-lora-civ-all')).toHaveText('✓ All looked up on Civitai');
  // turned off: a LoRA added is not looked up
  await app.locator('#od-lora-civ-auto').uncheck();
  await app.evaluate(() => (globalThis.__loraPicks = [{ file: 'later.safetensors', bytes: 5e6, layers: 280, rank: 4 }]));
  await app.click('#od-lora-import');
  await expect(app.locator('#od-lora-status')).toContainText('later added');
  await expect(app.locator('#od-lora-civ-all')).toHaveText('🔎 Look up 1 new on Civitai');
  expect((await app.evaluate(() => globalThis.__calls.hashes)).length).toBe(3);
  // decision 483: a chat model is told what each LoRA is, from its page, with its words
  await app.evaluate(() => document.querySelectorAll('.sheet.open [data-close]').forEach((x) => x.click()));
  await closeStudio(app);
  await app.fill('#input', 'hello');
  await app.click('#send-btn');
  await expect(app.locator('.msg.assistant').last()).not.toBeEmpty({ timeout: 20000 });
  const reqs = (await (await request.get(MOCK + '/__requests')).json()).filter((r) => r.messages);
  const desc = reqs.at(-1).tools.find((t) => t.function.name === 'make_image').function.description;
  expect(desc).toContain('"colorfix" (Anima Colorfix; style, anime; strength 0.8–1 suggested; its page says: “Fixes washed-out colors. Recommended weight: 0.8-1”; trigger words: colorfix, vivid colors)');
  expect(desc).toContain('"homemade"');
});
});

// decision 485: Anima LoRAs found on Civitai and downloaded into the phone's LoRA folder – with the user's key, only to
// Civitai; the file checked by Civitai's SHA-256 and kept with what Civitai says of it
test.describe('LoRAs from Civitai (decision 485)', () => {
test('browse and search Civitai, a link, the key asked for, downloaded into the LoRA folder with what Civitai says', async ({ app }) => {
  const SHA = 'c'.repeat(64);
  await app.addInitScript((SHA) => {
    globalThis.__keepFiles = true;
    globalThis.__loras = [];
    globalThis.__civAsked = [];
    const ver = (id, file, base = 'Anima') => ({ id, name: `v${id}`, baseModel: base, trainedWords: ['zzzcolor'], files: [{ name: file, sizeKB: 1024, type: 'Model', primary: true, hashes: { SHA256: SHA.toUpperCase() } }], images: [{ url: 'https://image.civitai.com/x/p/original=true/1.jpeg', nsfwLevel: 1, type: 'image', meta: { prompt: 'p' } }] });
    const colorfix = { id: 501, name: 'Anima Colorfix', type: 'LORA', nsfwLevel: 1, creator: { username: 'Volnovik' }, stats: { downloadCount: 12317 }, tags: ['style'], description: '<p>Weight 0.8</p>', modelVersions: [ver(5011, 'Anima colorfix (v1).safetensors')] };
    const noFile = { id: 502, name: 'Pickle only', type: 'LORA', modelVersions: [{ id: 5021, name: 'v1', baseModel: 'Anima', files: [{ name: 'x.pt', type: 'Model', hashes: { SHA256: SHA } }] }] };
    const linked = { id: 77, name: 'Linked one', type: 'LORA', stats: { downloadCount: 3 }, modelVersions: [ver(87, 'linked.safetensors'), ver(88, 'linked-v2.safetensors')] };
    globalThis.__ocmCivitaiGet = async (url) => {
      globalThis.__civAsked.push(url);
      if (url.includes('/api/v1/models?')) return { status: 200, body: JSON.stringify({ items: [colorfix, noFile], metadata: {} }) };
      if (url.endsWith('/api/v1/models/77')) return { status: 200, body: JSON.stringify(linked) };
      return { status: 404, body: '{}' };
    };
  }, SHA);
  await app.addInitScript(fakes);
  // the fake downloader puts the file in the LoRA list too, as the phone's folder would have it
  await app.addInitScript(() => {
    const d = globalThis.__ocmModelStore.download;
    // this download waits for Wi-Fi first, as after leaving the house: the LoRA's own line says so
    const on = globalThis.__ocmModelStore.addListener;
    const waits = [];
    globalThis.__ocmModelStore.addListener = (n, fn) => (n === 'waiting' && waits.push(fn), on(n, fn));
    globalThis.__ocmModelStore.download = async (o) => {
      if (o.folder === 'anima-loras') {
        waits.forEach((fn) => fn({ id: o.id, for: 'unmetered' }));
        await new Promise((r) => (globalThis.__wifiBack = r));
      }
      if (o.folder === 'anima-loras') (globalThis.__loras ||= []).push({ file: o.name, bytes: 1048576, mtime: 5, layers: 280, rank: 8, format: 'kohya' });
      return d({ ...o, size: o.size || 1048576 });
    };
  });
  await app.reload();
  await app.waitForSelector('body[data-ready="1"]');
  await openOnDevice(app);
  await app.click('#models-sheet .od-tab[data-tab="image"]');
  await app.click('#od-own-zip');
  await app.locator('#od-own-form .od-own-name').fill('Nova LoRA');
  await app.evaluate(() => (globalThis.__picks = [{ name: 'nova-lora.zip', bytes: 2.4e9, files: ['part0.bin', 'part1.bin', 'part2.bin', 'part3.bin', 'text.bin', 'dec.bin', 'qwen_embed_q8.raw', 't5_embed_f16.raw', 'qwen_tokenizer.json', 't5_tokenizer.json'], sizes: ['768x768'], loraSizes: ['768x768'] }]));
  await app.locator('#od-own-form .od-own-pick').click();
  await expect(app.locator('#toast')).toContainText('Nova LoRA is on this phone');
  const id = await app.locator('#od-own-list .od-row', { hasText: 'Nova LoRA' }).getAttribute('data-id');
  await toStudio(app);
  await studioSettings(app);
  await app.selectOption('#od-img-model', id);
  await app.selectOption('#od-shape', 'square');
  await app.selectOption('#od-size', '768');
  await app.click('#od-lora-add');
  // opened: the most downloaded Anima LoRAs; a model with no .safetensors file is left out
  await app.locator('#od-civ-find summary').click();
  const cards = app.locator('#od-civ-results .od-civ-item');
  await expect(cards).toHaveCount(1);
  expect(await app.evaluate(() => globalThis.__civAsked[0])).toBe('https://civitai.com/api/v1/models?types=LORA&baseModels=Anima&limit=20&sort=Most%20Downloaded');
  await expect(cards.first()).toContainText('Anima Colorfix');
  await expect(cards.first()).toContainText('by Volnovik · 12,317 downloads');
  await expect(cards.first().locator('.od-lora-civ-base')).toHaveText('Base model: Anima · 1 MB');
  await expect(cards.first().locator('.od-civ-words')).toHaveText('Trigger words: zzzcolor');
  // search words go to Civitai as asked – typed, with Backspace working (a key handler must not eat keys), and Enter
  await app.locator('#od-civ-q').pressSequentially('color fixx');
  await app.locator('#od-civ-q').press('Backspace');
  await expect(app.locator('#od-civ-q')).toHaveValue('color fix');
  await app.locator('#od-civ-q').press('Enter');
  await expect.poll(() => app.evaluate(() => globalThis.__civAsked.at(-1))).toContain('&query=color%20fix');
  // no key: asked for, nothing downloaded
  await cards.first().locator('.od-civ-get').click();
  await expect(app.locator('#toast')).toContainText('Civitai asks for an API key');
  expect(await app.evaluate(() => globalThis.__calls.downloads.filter((d) => d.folder === 'anima-loras').length)).toBe(0);
  await app.fill('#od-civ-key', 'KEY123');
  await app.locator('#od-civ-key').dispatchEvent('change');
  await cards.first().locator('.od-civ-get').click();
  await expect(cards.first().locator('.od-civ-progress')).toHaveText('waiting for Wi-Fi');
  await app.evaluate(() => globalThis.__wifiBack());
  await expect(app.locator('#toast')).toContainText('Anima Colorfix is on this phone', { timeout: 5000 });
  const dl = await app.evaluate(() => globalThis.__calls.downloads.find((d) => d.folder === 'anima-loras'));
  expect(dl).toMatchObject({ id: 'civ-5011', url: 'https://civitai.com/api/download/models/5011?token=KEY123', name: 'Anima_colorfix_v1_.safetensors', folder: 'anima-loras', size: 1048576, sha256: SHA });
  // in the library with what Civitai says of it, and the result says it is here
  await expect(cards.first().locator('.od-civ-get')).toHaveText('✓ On this phone');
  const item = app.locator('#od-lora-lib .od-lora-item', { hasText: 'Anima_colorfix_v1_' });
  await item.locator('.od-lora-more').click();
  await expect(item.locator('.od-lora-civ-head b')).toHaveText('Anima Colorfix · v5011');
  await expect(item.locator('.od-lora-word.trig')).toHaveText(['zzzcolor']);
  // a link: that model, the version it names first
  await app.fill('#od-civ-q', 'https://civitai.com/models/77/linked-one?modelVersionId=88');
  await app.click('#od-civ-go');
  await expect(cards).toHaveCount(1);
  await expect(cards.first()).toContainText('Linked one');
  await expect(cards.first().locator('.od-civ-ver')).toHaveValue('88');
});
});

// decision 413: pictures in replies – a tag drawn on the phone, with the character's look; web pictures as Chub uses them
const rpWithLook = async (app, { style = '' } = {}) => {
  await app.addInitScript(fakes);
  await app.reload();
  await app.waitForSelector('body[data-ready="1"]');
  await openOnDevice(app);
  await app.click('#models-sheet .od-tab[data-tab="image"]');
  await app.locator('.od-row[data-id="sd-anythingv5"] .od-acts .ghost-btn').click();
  await expect(app.locator('.od-row[data-id="sd-anythingv5"]')).toContainText('on this phone');
  await app.evaluate(() => document.querySelectorAll('.sheet.open [data-close]').forEach((x) => x.click()));
  await app.click('#menu-btn');
  await app.click('#open-personas');
  await app.setInputFiles('#card-file', seraphina);
  await app.locator('#persona-list .persona-item', { hasText: 'Seraphina' }).click();
  await app.click('#pe-look-box summary');
  await expect(app.locator('#pe-look-box .look-model option')).toContainText(["The Image Studio's model", 'Anything V5']);
  await app.fill('#pe-look-box .look-words', '1girl, auburn hair, green cloak');
  await app.fill('#pe-look-box .look-seed', '77');
  if (style) await app.fill('#pe-look-box .look-style', style);
  await expect(app.locator('#pe-look-box .look-sum')).toHaveText('– set');
  await app.click('#pe-save');
  await app.evaluate(() => document.querySelectorAll('.sheet.open [data-close]').forEach((x) => x.click()));
  await app.click('.persona-pick:has-text("Seraphina")');
  await app.click('#cv-chat');
};

test.describe('pictures in roleplay replies (decision 413)', () => {
  // decision 522: a card's cast – a picture that names one of them is drawn with their look, not the card's
  test('a character of the cast is drawn with their own look; the model is told who they are', async ({ app, request }) => {
    await rpWithLook(app);
    await app.click('#menu-btn');
    await app.click('#open-personas');
    await app.locator('#persona-list .persona-item', { hasText: 'Seraphina' }).click();
    await app.evaluate(() => (document.querySelector('#pe-look-box').open = true));
    await app.click('#pe-look-box .look-cast > summary');
    await app.click('#pe-look-box .cast-add');
    const row = app.locator('#pe-look-box .cast-row').last();
    await row.locator('.cast-name').fill('Midori');
    await row.locator('.cast-words').fill('1girl, long green hair, glasses');
    await row.locator('.cast-seed').fill('99');
    await app.click('#pe-save');
    // kept
    await app.evaluate(() => document.querySelectorAll('.sheet.open [data-close]').forEach((x) => x.click()));
    await app.click('#menu-btn');
    await app.click('#open-personas');
    await app.locator('#persona-list .persona-item', { hasText: 'Seraphina' }).click();
    await app.evaluate(() => (document.querySelector('#pe-look-box').open = true));
    await expect(app.locator('#pe-look-box .look-cast > summary')).toContainText('(1)');
    await expect(app.locator('#pe-look-box .cast-row .cast-name')).toHaveValue('Midori');
    await app.evaluate(() => document.querySelectorAll('.sheet.open [data-close]').forEach((x) => x.click()));
    await send(app, 'CASTREPLY'); // in the Seraphina chat rpWithLook opened
    const reqs = (await (await request.get(MOCK + '/__requests')).json()).filter((r) => r.messages);
    expect(String(reqs.at(-1).messages[0].content)).toContain('Characters with a saved look for pictures: Midori.');
    const reply = app.locator('.msg.assistant').last();
    await reply.locator('.rp-pic-draw').click();
    await expect(reply.locator('.rp-pic-card img')).toHaveCount(1, { timeout: 15000 });
    const g = await app.evaluate(() => globalThis.__calls.gens.at(-1));
    expect(g.prompt).toBe('1girl, long green hair, glasses, Midori, sitting by a campfire, night');
    expect(g.prompt).not.toContain('auburn');
    expect(g.seed).toBe(99);
  });
  test('a tag is a card with Draw; drawn with the look, kept with the message; the model is told how; a web picture shows', async ({ app, request }) => {
    await rpWithLook(app);
    await send(app, 'PICREPLY');
    const reply = app.locator('.msg.assistant').last();
    const card = reply.locator('.rp-pic-card');
    await expect(card).toHaveCount(1);
    await expect(card.locator('.rp-pic-text')).toHaveText('🖼 Seraphina by the fire');
    await expect(reply.locator('.md')).not.toContainText('imagine:');
    await expect(reply.locator('img[src="https://example.com/w.png"]')).toHaveCount(1);
    const reqs = (await (await request.get(MOCK + '/__requests')).json()).filter((r) => r.messages);
    expect(String(reqs.at(-1).messages[0].content)).toContain('![a short caption](imagine:');
    const before = await app.evaluate(() => globalThis.__calls.gens.length);
    await card.locator('.rp-pic-draw').click();
    await expect(reply.locator('.rp-pic-card img')).toHaveCount(1, { timeout: 15000 });
    const g = await app.evaluate(() => globalThis.__calls.gens.at(-1));
    expect(await app.evaluate(() => globalThis.__calls.gens.length)).toBe(before + 1);
    expect(g).toMatchObject({ name: 'sd-anythingv5', prompt: '1girl, auburn hair, green cloak, Seraphina, sitting by a campfire, night, warm light', seed: 77 });
    expect(g.negative).toContain('watermark');
    await expect(reply.locator('.rp-pic-draw')).toHaveText('↻');
    // kept with the message: there after the app starts again, and not drawn again
    await app.reload();
    await app.waitForSelector('body[data-ready="1"]');
    await app.click('#menu-btn');
    await app.locator('#conv-list .conv-item', { hasText: 'PICREPLY' }).first().click();
    await expect(app.locator('.msg.assistant').last().locator('.rp-pic-card img')).toHaveCount(1, { timeout: 10000 });
    expect(await app.evaluate(() => globalThis.__calls.gens.length)).toBe(0); // (a new page: nothing drawn again)
  });

  // decision 431: the art style goes first into every picture of the chat
  test('the look\'s art style is drawn in', async ({ app }) => {
    await rpWithLook(app, { style: 'watercolor, soft lighting' });
    await send(app, 'PICREPLY');
    const reply = app.locator('.msg.assistant').last();
    await reply.locator('.rp-pic-draw').click();
    await expect(reply.locator('.rp-pic-card img')).toHaveCount(1, { timeout: 15000 });
    expect(await app.evaluate(() => globalThis.__calls.gens.at(-1).prompt)).toBe('watercolor, soft lighting, 1girl, auburn hair, green cloak, Seraphina, sitting by a campfire, night, warm light');
  });

  test.describe('drawn by themselves, web pictures on a tap', () => {
    test.use({ appSettings: { prefs: { rpPics: 'auto', webPics: 'tap' } } });
    test('the picture is drawn after the reply without a tap; the web picture waits for one', async ({ app }) => {
      await rpWithLook(app);
      const before = await app.evaluate(() => globalThis.__calls.gens.length);
      await send(app, 'PICREPLY');
      const reply = app.locator('.msg.assistant').last();
      await expect(reply.locator('.rp-pic-card img')).toHaveCount(1, { timeout: 15000 });
      expect(await app.evaluate(() => globalThis.__calls.gens.length)).toBe(before + 1);
      await expect(reply.locator('img[src="https://example.com/w.png"]')).toHaveCount(0);
      await reply.locator('.web-pic-load').click();
      await expect(reply.locator('img[src="https://example.com/w.png"]')).toHaveCount(1);
    });
  });

  test.describe('off', () => {
    test.use({ appSettings: { prefs: { rpPics: 'off' } } });
    test('the model is not told, and a tag shows its caption without a Draw button', async ({ app, request }) => {
      await rpWithLook(app);
      await send(app, 'PICREPLY');
      const reply = app.locator('.msg.assistant').last();
      await expect(reply.locator('.rp-pic-card .rp-pic-text')).toHaveText('🖼 Seraphina by the fire');
      await expect(reply.locator('.rp-pic-draw')).toHaveCount(0);
      const reqs = (await (await request.get(MOCK + '/__requests')).json()).filter((r) => r.messages);
      expect(String(reqs.at(-1).messages[0].content)).not.toContain('imagine:');
    });
  });
});

// decision 414: expression portraits drawn from the look, shown for the reply's mood; the story's places as the background
test.describe('expression portraits and scene backgrounds (decision 414)', () => {
  test('portraits are drawn with the look and its seed, kept without saving, and a reply shows the one for its mood', async ({ app }) => {
    await rpWithLook(app);
    await app.click('#menu-btn');
    await app.click('#open-personas');
    await app.locator('#persona-list .persona-item', { hasText: 'Seraphina' }).click();
    await app.locator('#pe-look-box').evaluate((d) => (d.open = true)); // (it stays open from the last time)
    const box = app.locator('#pe-look-box .look-portraits');
    await expect(box.locator('.look-mood')).toHaveCount(8);
    const before = await app.evaluate(() => globalThis.__calls.gens.length);
    await box.locator('.look-moods-all').click();
    await expect(box.locator('.look-mood.drawn')).toHaveCount(8, { timeout: 30000 });
    const gens = await app.evaluate((n) => globalThis.__calls.gens.slice(n), before);
    expect(gens).toHaveLength(8);
    expect(gens.every((g) => g.seed === 77 && g.prompt.startsWith('1girl, auburn hair, green cloak, upper body portrait'))).toBe(true);
    expect(gens[1].prompt).toContain('happy, smiling');
    // closed without Save: the portraits are kept all the same
    await app.evaluate(() => document.querySelectorAll('.sheet.open [data-close]').forEach((x) => x.click()));
    await send(app, 'MOODREPLY');
    const reply = app.locator('.msg.assistant').last();
    await expect(reply.locator('.msg-avatar[data-mood="happy"] img')).toHaveCount(1);
    await expect(reply.locator('.rp-portrait')).toHaveCount(0); // "As the reply's picture" is the default
    // after a restart: still there
    await app.reload();
    await app.waitForSelector('body[data-ready="1"]');
    await app.click('#menu-btn');
    await app.locator('#conv-list .conv-item', { hasText: 'MOODREPLY' }).first().click();
    await expect(app.locator('.msg.assistant').last().locator('.msg-avatar[data-mood="happy"] img')).toHaveCount(1);
  });

  test.describe('scene background, big portraits', () => {
    test.use({ appSettings: { prefs: { rpBg: 'scene', rpPortraits: 'big' } } });
    test('the model is asked for scenes; the place is drawn by itself (no one in it) and goes behind the chat', async ({ app, request }) => {
      await rpWithLook(app);
      // until the first place: the character's card art
      await expect(app.locator('#chat-bg')).toBeVisible();
      const bgUrl = () => app.locator('#chat-bg').evaluate((n) => n.style.getPropertyValue('--bg-url'));
      const cardBg = await bgUrl();
      const before = await app.evaluate(() => globalThis.__calls.gens.length);
      await send(app, 'SCENEREPLY');
      const reply = app.locator('.msg.assistant').last();
      await expect(reply.locator('.rp-pic-card.scene .rp-pic-text')).toHaveText('🏞 the old mill');
      await expect(reply.locator('.rp-pic-card.scene img')).toHaveCount(1, { timeout: 15000 });
      const g = await app.evaluate((n) => globalThis.__calls.gens.slice(n), before);
      expect(g).toHaveLength(1); // only the scene: other pictures wait for a tap
      expect(g[0].prompt).toBe('an old watermill at dusk, mossy stones, scenery, no humans');
      expect(g[0].negative).toContain('people');
      expect(g[0].height).toBeGreaterThan(g[0].width);
      await expect.poll(bgUrl).not.toBe(cardBg);
      expect(await bgUrl()).toContain('data:image');
      // big portraits: none drawn yet, so the reply keeps its avatar
      await expect(reply.locator('.rp-portrait')).toHaveCount(0);
      const reqs = (await (await request.get(MOCK + '/__requests')).json()).filter((r) => r.messages);
      expect(String(reqs.at(-1).messages[0].content)).toContain('![scene: the place in a few words]');
    });
  });
});

// decision 415: a photo the character sends; a lorebook entry's picture words in a picture that names it
test.describe('photos and lorebook pictures (decision 415)', () => {
  const entry = { id: 'le_t', name: 'Tower', keys: ['Black Tower'], secondaryKeys: [], selective: false, logic: 'and_any', content: 'The Black Tower stands on the cliff.', enabled: true, constant: false, order: 100, position: 'before', depth: 4, role: 'system', probability: 100, wholeWords: true, caseSensitive: false, pic: 'black stone tower, red banners' };
  test.use({ appSettings: { lorebooks: [{ id: 'lb_t', name: 'The coast', entries: [entry], scanDepth: 4, budgetTokens: 2048, recursive: true }], userPersonas: [{ id: 'up_x', name: 'Alex', description: '', lorebookId: 'lb_t' }], defaultUserPersonaId: 'up_x' } });
  test('a photo tag is a photo card, drawn as a phone photo with the look and the lorebook words; the model is told how', async ({ app, request }) => {
    await rpWithLook(app);
    await send(app, 'PHOTOREPLY');
    const reply = app.locator('.msg.assistant').last();
    const card = reply.locator('.rp-pic-card.photo');
    await expect(card.locator('.rp-pic-text')).toHaveText('📷 me at the tower');
    const sys = String((await (await request.get(MOCK + '/__requests')).json()).filter((r) => r.messages).at(-1).messages[0].content);
    expect(sys).toContain('![photo: a short caption]');
    const before = await app.evaluate(() => globalThis.__calls.gens.length);
    await card.locator('.rp-pic-draw').click();
    await expect(card.locator('img')).toHaveCount(1, { timeout: 15000 });
    const g = await app.evaluate((n) => globalThis.__calls.gens.slice(n), before);
    expect(g).toHaveLength(1);
    expect(g[0].prompt).toBe('smartphone photo, candid snapshot, 1girl, auburn hair, green cloak, black stone tower, red banners, Seraphina standing at the black tower, waving');
    expect(g[0].seed).toBe(77);
    expect(g[0].height).toBeGreaterThan(g[0].width);
  });
  test("an entry's picture words are set in its More options", async ({ app }) => {
    await app.evaluate(() => document.querySelector('#settings-lorebooks').click());
    await app.locator('#lb-list .persona-item', { hasText: 'The coast' }).click();
    await app.locator('.lore-adv summary').first().click();
    await expect(app.locator('.lore-pic').first()).toHaveValue('black stone tower, red banners');
    await expect(app.locator('.lore-pic-test').first()).toBeVisible();
  });
});

// decision 416: the pictures in a chat; a test picture of the look as the avatar
test.describe('pictures in a chat, and an avatar from the look (decision 416)', () => {
  test('a chat that is not a roleplay and has no pictures has no Pictures item (decision 451)', async ({ app }) => {
    await send(app, 'hello');
    await app.click('#chat-more-btn');
    await app.click('#cm-more');
    await expect(app.locator('#cm-export')).toBeVisible();
    await expect(app.locator('#cm-gallery')).toBeHidden();
  });
  test('the chat menu shows the pictures drawn in it; one opens big; ✕ closes the grid', async ({ app }) => {
    await rpWithLook(app);
    await send(app, 'PICREPLY');
    const reply = app.locator('.msg.assistant').last();
    await reply.locator('.rp-pic-draw').click();
    await expect(reply.locator('.rp-pic-card img')).toHaveCount(1, { timeout: 15000 });
    await app.click('#chat-more-btn');
    await app.click('#cm-more');
    await app.click('#cm-gallery');
    const g = app.locator('.pic-gallery');
    await expect(g).toContainText('Pictures in this chat (1)');
    await expect(g.locator('.pic-gallery-item img')).toHaveCount(1);
    await expect(g.locator('figcaption')).toHaveText('🖼 Seraphina by the fire');
    await g.locator('.pic-gallery-item img').click();
    await expect(app.locator('#preview-sheet')).toHaveClass(/open/);
    await app.evaluate(() => document.querySelectorAll('#preview-sheet [data-close]').forEach((x) => x.click()));
    await g.locator('.pic-gallery-close').click();
    await expect(g).toHaveCount(0);
  });
  test('a test picture of the look becomes the avatar when the character is saved', async ({ app }) => {
    await rpWithLook(app);
    await app.click('#menu-btn');
    await app.click('#open-personas');
    await app.locator('#persona-list .persona-item', { hasText: 'Seraphina' }).click();
    await app.locator('#pe-look-box').evaluate((d) => (d.open = true));
    const before = await app.locator('#pe-avatar img').getAttribute('src').catch(() => null);
    await app.click('#pe-look-box .look-test');
    await app.locator('#pe-look-box .look-use-avatar').click();
    await expect(app.locator('#pe-look-box .look-use-avatar')).toHaveText('✓ The avatar – Save to keep it');
    const now = await app.locator('#pe-avatar img').getAttribute('src');
    expect(now).toMatch(/^data:image\/jpeg/);
    expect(now).not.toBe(before);
    await app.click('#pe-save');
    await app.evaluate(() => document.querySelectorAll('.sheet.open [data-close]').forEach((x) => x.click()));
    await expect(app.locator('#persona-avatar img')).toHaveAttribute('src', now); // the chat's header: Seraphina's new avatar
  });
});

// decision 439: the Image Studio starts the engine – and loads Anima Turbo's drawing model for its size – while the
// prompt is typed
test('the Image Studio warms the image engine for the chosen model and size', async ({ app }) => {
  await app.addInitScript(() => (globalThis.__files0 = [{ name: 'anima-turbo-11', bytes: 4305539620, folder: true }]));
  await app.addInitScript(fakes);
  await app.addInitScript(() => {
    globalThis.__ramGb = 11.2;
    globalThis.__ocmLocalDream.start = async (o) => ((globalThis.__calls.starts ||= []).push(o), { backend: 'npu' });
  });
  await app.reload();
  await app.waitForSelector('body[data-ready="1"]');
  await openOnDevice(app);
  await app.click('#models-sheet .od-tab[data-tab="image"]');
  await expect(app.locator('.od-row[data-id="anima-turbo-11"]')).toContainText('on this phone', { timeout: 10000 });
  await toStudio(app);
  // opening the Studio warms it for the model and size it has now
  await expect.poll(() => app.evaluate(() => (globalThis.__calls.starts || []).length)).toBeGreaterThan(0);
  await app.selectOption('#od-img-model', 'anima-turbo-11');
  await app.selectOption('#od-shape', 'portrait');
  await app.selectOption('#od-size', '512');
  // tapping into the prompt: warmed for the size chosen since
  await app.locator('#od-prompt').focus();
  await expect.poll(() => app.evaluate(() => globalThis.__calls.starts.at(-1))).toMatchObject({ kind: 'animaturbo', width: 384, height: 672 });
});

// why and when a model on this phone was loaded or let go (src/modellog.js): read in Settings › Data › Error log
test('the log of the local models: a load for a reply, a switch, your let-go, a picture, and the app started again', async ({ app }) => {
  await app.addInitScript(() => (globalThis.__keepFiles = true));
  await app.addInitScript(fakes);
  await app.reload();
  await app.waitForSelector('body[data-ready="1"]');
  const get = async (id) => {
    await app.locator(`.od-row[data-id="${id}"] .od-acts .ghost-btn`, { hasText: '⬇' }).click();
    await expect(app.locator(`.od-row[data-id="${id}"]`)).toContainText('on this phone', { timeout: 5000 });
  };
  const chatWith = async (id, text) => {
    await app.locator(`.od-row[data-id="${id}"] .primary-btn`).click();
    await app.fill('#input', text);
    await app.click('#send-btn');
    await expect(app.locator('.msg.assistant').last()).toContainText('Hello from the phone.', { timeout: 15000 });
    await app.waitForFunction(() => !document.body.classList.contains('streaming'));
  };
  await openOnDevice(app);
  await get('gemma-4-e2b');
  await get('qwen3.5-0.8b');
  await chatWith('gemma-4-e2b', 'Alex has a secret');
  await openOnDevice(app);
  await chatWith('qwen3.5-0.8b', 'and another');
  await openOnDevice(app);
  await app.locator('#od-now .ghost-btn', { hasText: 'Let it go' }).click();
  await expect(app.locator('#od-now')).toContainText('No text model in memory');
  await app.click('#models-sheet .od-tab[data-tab="image"]');
  await app.locator('.od-row[data-id="sd-anythingv5"] .od-acts .ghost-btn').click();
  await toStudio(app);
  await expect(app.locator('#od-imagine')).toBeVisible({ timeout: 5000 });
  await app.fill('#od-prompt', 'a red kite');
  await app.click('#od-generate');
  await expect(app.locator('#od-gen-status')).toContainText('Made ');
  await closeStudio(app);
  const openLog = async () => {
    await app.click('#menu-btn');
    await app.click('#open-settings');
    await app.click('.set-item[data-page="data"]');
    await expect(app.locator('#errlog-count')).toHaveText(''); // they are no errors, and not counted as such
    await app.click('#errlog-open');
    await app.locator('#errlog-filters .filter-chip', { hasText: 'Local models' }).click();
  };
  await openLog();
  const rows = app.locator('#errlog-list .errlog-item');
  await expect(rows).toHaveCount(5);
  const oldest = (n) => rows.nth(4 - n);
  await expect(oldest(0)).toContainText(/Text · loaded.*Gemma 4 E2B · on gpu .*for: a chat reply/);
  await expect(oldest(1)).toContainText(/Text · let go.*Gemma 4 E2B · was in memory for .* · why: Qwen 3\.5 0\.8B was needed \(a chat reply\)/);
  await expect(oldest(2)).toContainText(/Text · loaded.*Qwen 3\.5 0\.8B · .*for: a chat reply/);
  await expect(oldest(3)).toContainText(/Text · let go.*Qwen 3\.5 0\.8B · .*why: you tapped “Let it go”/);
  await expect(oldest(4)).toContainText(/Pictures · loaded.*Anything V5.*for: a picture in the Image Studio/);
  // Copy gives these lines
  await app.evaluate(() => (navigator.clipboard.writeText = async (t) => void (globalThis.__copied = t)));
  await app.click('#errlog-copy');
  const copied = await app.evaluate(() => globalThis.__copied);
  expect(copied.split('\n')).toHaveLength(5);
  expect(copied).toContain('why: you tapped “Let it go”');
  expect(copied).not.toMatch(/Alex|secret|kite/);
  // the app started again: what was in memory went with it
  await app.reload();
  await app.waitForSelector('body[data-ready="1"]');
  await openLog();
  await expect(rows).toHaveCount(6);
  await expect(rows.first()).toContainText(/Pictures · let go.*Anything V5 · why: the app was closed or ended/);
  await app.click('#errlog-clear');
  await expect(rows).toHaveCount(0);
});
