import { test, expect } from './helpers.js';

// the Models sheet: from the model picker's Local chip (decision 298 – no sidebar button any more)
const openOnDevice = async (app) => {
  await app.click('#model-btn');
  await app.click('#model-filters .filter-chip.local');
  await app.click('#model-local-manage');
};

// decision 296: GGUF models on llama.cpp – a stand-in phone (ModelStore) and engine (Llama), Hugging Face's API faked
const fakes = () => {
  const GB = 1024 ** 3;
  const subs = { store: {}, llama: {} };
  const on = (bag) => async (name, fn) => ((bag[name] ||= []).push(fn), { remove() {} });
  const emit = (bag, name, e) => (bag[name] || []).forEach((fn) => fn(e));
  globalThis.__calls = { downloads: [], chats: [] };
  globalThis.__ocmModelStore = {
    device: async () => ({ totalMem: 7.6 * GB, availMem: 3 * GB, abi: 'arm64-v8a', soc: 'SM8550', freeBytes: 40 * GB }),
    addListener: on(subs.store),
    download: async (o) => {
      globalThis.__calls.downloads.push(o);
      // the phone's files outlast a reload
      const files = JSON.parse(localStorage.getItem('fake-files') || '[]');
      files.push({ name: o.name, bytes: o.size });
      localStorage.setItem('fake-files', JSON.stringify(files));
      setTimeout(() => emit(subs.store, 'finished', { id: o.id, ok: true, path: '/models/' + o.name }), 200);
    },
    cancel: async () => {},
    remove: async (o) => localStorage.setItem('fake-files', JSON.stringify(JSON.parse(localStorage.getItem('fake-files') || '[]').filter((f) => f.name !== o.name))),
    list: async () => ({ models: JSON.parse(localStorage.getItem('fake-files') || '[]') }),
  };
  globalThis.__ocmLlama = {
    addListener: on(subs.llama),
    chat: async (o) => {
      globalThis.__calls.chats.push(o);
      setTimeout(() => {
        for (const w of ['Hello ', 'from ', 'llama.cpp.']) emit(subs.llama, 'token', { id: o.id, text: w });
        emit(subs.llama, 'done', { id: o.id, text: 'Hello from llama.cpp.', ...(globalThis.__cutOnce ? ((globalThis.__cutOnce = false), { stopped: 'length' }) : {}), backend: o.backend === 'npu' ? (globalThis.__noNpu ? `cpu (${globalThis.__noNpu}) (llama.cpp)` : 'npu (HTP0) (llama.cpp)') : o.backend === 'gpu' ? (globalThis.__noGpu ? `cpu (${globalThis.__noGpu}) (llama.cpp)` : `${globalThis.__gpuLine || 'gpu (QUALCOMM Adreno(TM) 830)'} (llama.cpp)`) : 'cpu (llama.cpp)', generated: 3, decodeTps: o.draft ? { 1: 13, 2: 14, 3: 15, 4: 13 }[o.draft] : { 6: 12, 8: 11 }[o.tryThreads] || 10, prefillTps: o.backend === 'npu' && !globalThis.__noNpu ? 640 : 120, ...(o.backend === 'npu' && !globalThis.__noNpu ? { npuMath: (globalThis.__npuMathUsed ||= o.npuMath) } : {}), threads: o.threads || 4, fastCores: 8, accepted: o.draft ? 30 : 0, drafted: o.draft ? 40 : 0, reused: 0, prompt: 20, ...(globalThis.__arch ? { arch: globalThis.__arch, nEmbd: 1536, helper: !!(o.helper && o.draft), helperWhy: '', fa: 'on', splits: '1' } : {}) });
      }, 30);
    },
    cancel: async () => {},
    unload: async () => {},
    retryGpu: async (o) => (globalThis.__calls.retries ||= []).push(o.name),
  };
};

test('GGUF models: the catalogue, a model found on Hugging Face, a chat with it, and the MTP speed test', async ({ app }) => {
  const sha = 'd'.repeat(64);
  await app.route('https://huggingface.co/api/models?**', (r) => r.fulfill({ json: [{ id: 'acme/Tiny-Chat-GGUF', downloads: 12000 }], headers: { 'access-control-allow-origin': '*' } }));
  await app.route('https://huggingface.co/api/models/acme/Tiny-Chat-GGUF?blobs=true', (r) =>
    r.fulfill({
      headers: { 'access-control-allow-origin': '*' },
      json: {
        sha: 'e'.repeat(40),
        cardData: { license: 'apache-2.0' },
        gguf: { architecture: 'llama' },
        siblings: [
          { rfilename: 'Tiny-Chat-Q8_0.gguf', lfs: { sha256: 'f'.repeat(64), size: 900000000 } },
          { rfilename: 'Tiny-Chat-Q4_0.gguf', lfs: { sha256: sha, size: 500000000 } },
          { rfilename: 'mmproj-Tiny-F16.gguf', lfs: { sha256: sha, size: 100000000 } },
        ],
      },
    }),
  );
  await app.addInitScript(fakes);
  await app.reload();
  await app.waitForSelector('body[data-ready="1"]');
  await openOnDevice(app);
  // the catalogue: five GGUFs, the 9B said to be too big for 7.6 GB
  await expect(app.locator('#od-gguf-list .od-row')).toHaveCount(5);
  await expect(app.locator('#od-gguf-list .od-row[data-id="k2-horizon-3.7b"]')).toContainText('K2 Horizon 3.7B');
  await expect(app.locator('#od-gguf-list .od-row[data-id="qwen3.5-9b-mtp"]')).toContainText('Not for this phone');
  // search Hugging Face, open a repo: its files, the projector left out, Q4_0 suggested
  // decision 340: Backspace deletes in the search box (its key handler cancelled every key but Enter)
  await app.fill('#od-hf-q', 'tiny chatxx');
  await app.press('#od-hf-q', 'Backspace');
  await app.press('#od-hf-q', 'Backspace');
  await expect(app.locator('#od-hf-q')).toHaveValue('tiny chat');
  await app.press('#od-hf-q', 'Enter'); // Enter still searches, and lets the keyboard go
  await expect(app.locator('.od-hf-repo', { hasText: 'acme/Tiny-Chat-GGUF' })).toBeVisible();
  expect(await app.evaluate(() => document.activeElement?.id)).not.toBe('od-hf-q');
  await app.click('#od-hf-go');
  await app.locator('.od-hf-repo', { hasText: 'acme/Tiny-Chat-GGUF' }).click();
  // decision 544: its vision file is listed as one, never suggested
  await expect(app.locator('.od-hf-file')).toHaveCount(3);
  await expect(app.locator('.od-hf-file').first()).toContainText('mmproj-Tiny-F16.gguf · vision: lets the models here read pictures');
  await expect(app.locator('.od-hf-file', { hasText: 'Q4_0' })).toContainText('suggested');
  await app.locator('.od-hf-file .primary-btn').click();
  // a pinned, checked download under a name made from its checksum
  const row = app.locator('#od-gguf-list .od-row[data-id="hf-dddddddddddd"]');
  await expect(row).toContainText('from Hugging Face');
  await expect(row).toContainText('on this phone', { timeout: 5000 });
  const dl = await app.evaluate(() => globalThis.__calls.downloads.at(-1));
  expect(dl).toMatchObject({ id: 'hf-dddddddddddd', name: 'hf-dddddddddddd.gguf', size: 500000000, sha256: sha });
  expect(dl.url).toBe(`https://huggingface.co/acme/Tiny-Chat-GGUF/resolve/${'e'.repeat(40)}/Tiny-Chat-Q4_0.gguf`);
  // use it: the reply comes from llama.cpp, with the chat sent as messages
  await row.locator('.primary-btn').click();
  await app.fill('#input', 'hi there');
  await app.click('#send-btn');
  await expect(app.locator('.msg.assistant').last()).toContainText('Hello from llama.cpp.', { timeout: 15000 });
  const chat = await app.evaluate(() => globalThis.__calls.chats.at(-1));
  expect(chat).toMatchObject({ name: 'hf-dddddddddddd.gguf', ctx: 4096, draft: 0 });
  expect(chat.messages.at(-1)).toEqual({ role: 'user', content: 'hi there' });
  // after a reload the added model is still there (kept in settings), and still in use
  await app.reload();
  await app.waitForSelector('body[data-ready="1"]');
  await openOnDevice(app);
  await expect(app.locator('#od-gguf-list .od-row[data-id="hf-dddddddddddd"]')).toContainText('on this phone');
  // an MTP model: the speed test measures with and without the head and keeps the faster
  await app.locator('#od-gguf-list .od-row[data-id="qwen3.5-2b-mtp"] .od-acts .ghost-btn').click();
  const mtp = app.locator('#od-gguf-list .od-row[data-id="qwen3.5-2b-mtp"]');
  await expect(mtp).toContainText('MTP head: off until a speed test', { timeout: 5000 });
  await expect(mtp.locator('.od-speed')).toHaveAttribute('title', /with 4, 6 and 8 threads .* the MTP head guessing 1, 2, 3 and 4 tokens ahead/);
  await mtp.locator('.od-speed').click();
  // decision 346: 1 to 4 tokens ahead tried, the fastest kept
  await expect(mtp.locator('.od-mtp')).toContainText('MTP head: on, guessing 3 ahead – 15.0 tokens/s with it, 12.0 without', { timeout: 8000 });
  await expect(mtp.locator('.od-mtp')).toContainText('Guesses tried: 1 ahead → 13.0, 2 ahead → 14.0, 3 ahead → 15.0, 4 ahead → 13.0.');
  // decision 344: 4, 6 and 8 threads tried on the loaded model, the fastest kept
  await expect(mtp.locator('.od-mtp')).toContainText('With 6 threads: 15.0 tokens/s writing, 120 reading the chat. Threads tried: 4 → 10.0, 6 → 12.0, 8 → 11.0.');
  await expect(mtp.locator('.od-tuned')).toContainText('6 threads');
  // decision 471: ⚙'s On or Off is said first – the line told only what the speed test chose
  if (!(await mtp.locator('.od-set').count())) await mtp.locator('.od-gear').click();
  const mtpPick = mtp.locator('.od-set-row', { hasText: /^MTP head/ }).locator('select');
  await mtpPick.selectOption('off');
  await expect(mtp.locator('.od-mtp')).toContainText('MTP head: off (set in ⚙). ');
  await mtpPick.selectOption('on');
  await expect(mtp.locator('.od-mtp')).toContainText('MTP head: on (set in ⚙), guessing 3 ahead. ');
  await mtpPick.selectOption('');
  await expect(mtp.locator('.od-mtp')).not.toContainText('set in ⚙');
  const runs = await app.evaluate(() => globalThis.__calls.chats.slice(-20).map((c) => ({ draft: c.draft, side: c.side, name: c.name, try: c.tryThreads || 0 })));
  // a warm-up, a long chat read once, the thread counts there and back; without the head, a few words to load it, 1 to 4
  // ahead there and back, and without it again (the model loads again: a few words first)
  const q = (draft, t) => ({ draft, side: true, name: 'qwen3.5-2b-mtp.gguf', try: t });
  expect(runs).toEqual([q(0, 0), q(0, 0), q(0, 4), q(0, 6), q(0, 8), q(0, 8), q(0, 6), q(0, 4), q(0, 6), q(2, 6), q(1, 6), q(2, 6), q(3, 6), q(4, 6), q(4, 6), q(3, 6), q(2, 6), q(1, 6), q(0, 6), q(0, 6)]);
  // delete the added model: gone from the list
  app.once('dialog', (d) => d.accept());
  await app.locator('#od-gguf-list .od-row[data-id="hf-dddddddddddd"] .od-acts .ghost-btn[aria-label="Delete"]').click();
  await expect(app.locator('#od-gguf-list .od-row[data-id="hf-dddddddddddd"]')).toHaveCount(0);
});

// decision 427: a GGUF on the Snapdragon NPU (llama.cpp's Hexagon backend, experimental)
test('a GGUF set to run on the NPU: sent with the NPU asked for, said where it runs, a fallback said, and a crash kept apart from the GPU', async ({ app }) => {
  await app.addInitScript(fakes);
  await app.reload();
  await app.waitForSelector('body[data-ready="1"]');
  await openOnDevice(app);
  const row = app.locator('#od-gguf-list .od-row[data-id="k2-horizon-3.7b"]');
  await row.locator('.od-acts .ghost-btn').click();
  await expect(row).toContainText('on this phone', { timeout: 5000 });
  await row.locator('.od-gear').click();
  const runs = row.locator('.od-set .od-set-row', { hasText: 'Runs on' });
  await runs.locator('select').selectOption('npu');
  await expect(row.locator('.od-where')).toHaveText('NPU');
  await expect(row.locator('.od-where')).toHaveAttribute('title', /NPU \(experimental\)/);
  await expect(row.locator('.od-tuned')).toContainText('NPU');
  // its own crash record is cleared, not the GPU's
  expect(await app.evaluate(() => globalThis.__calls.retries)).toEqual(['k2-horizon-3.7b.gguf']);
  await row.locator('.primary-btn').click();
  await app.fill('#input', 'hi there');
  await app.click('#send-btn');
  await expect(app.locator('.msg.assistant').last()).toContainText('Hello from llama.cpp.', { timeout: 15000 });
  // decision 429/433: with the NPU's sums, llama.cpp's own unless chosen
  expect(await app.evaluate(() => globalThis.__calls.chats.at(-1))).toMatchObject({ name: 'k2-horizon-3.7b.gguf', backend: 'npu', npuMath: 'fast' });
  await expect(app.locator('.msg.assistant').last().locator('.act-meta')).toHaveText('20 in · 3 out · 10.0 tok/s · read 640 tok/s · NPU');
  // decision 429: the model picker's Local list says which model is in memory, and lets it go
  await app.click('#model-btn');
  await app.click('#model-filters .filter-chip.local');
  await expect(app.locator('#model-local-mem')).toContainText('In memory: K2 Horizon 3.7B');
  await app.locator('#model-local-mem .ghost-btn', { hasText: 'Let it go' }).click();
  await expect(app.locator('#toast')).toContainText('K2 Horizon 3.7B let go of its memory');
  await expect(app.locator('#model-local-mem')).toHaveCount(0);
  await app.click('#model-sheet [data-close]');
  // the next reply loads it again
  await app.fill('#input', 'hi again');
  await app.click('#send-btn');
  await expect(app.locator('.msg.assistant')).toHaveCount(2, { timeout: 15000 });
  await expect(app.locator('.msg.assistant').last()).toContainText('Hello from llama.cpp.', { timeout: 15000 });
  await openOnDevice(app);
  await expect(app.locator('#od-now')).toContainText('In memory: K2 Horizon 3.7B · on the NPU (HTP0)');
  // the NPU's sums (decision 429): chosen here; the engine keeps what it took until the app starts again
  const sums = app.locator('#od-npu-math select');
  await expect(sums).toHaveValue('fast');
  await expect(sums.locator('option')).toHaveText(['Standard – llama.cpp’s own (default)', 'Most exact – 16-bit throughout, slowest']);
  await sums.selectOption('exact');
  await expect(app.locator('#od-npu-math')).toContainText('The NPU is using Standard until the app is started again.');
  await app.click('#models-sheet [data-close]');
  // a phone without an NPU llama.cpp can use: the CPU, said once
  await app.evaluate(() => (globalThis.__noNpu = 'the NPU did not answer (not a Snapdragon with one llama.cpp knows, or its driver refused)'));
  await app.fill('#input', 'again');
  await app.click('#send-btn');
  await expect(app.locator('.msg.assistant')).toHaveCount(3, { timeout: 15000 });
  await expect(app.locator('#toast')).toContainText('K2 Horizon 3.7B runs on the CPU: the NPU did not answer');
  expect(await app.evaluate(() => globalThis.__calls.chats.at(-1).npuMath)).toBe('exact'); // the new choice is sent
  // the NPU once closed the app with it: its ⚙ offers to try the NPU again; the GPU's record is untouched
  await app.evaluate(() => (globalThis.__noNpu = 'the NPU closed the app the last time this model ran on it (Android: a crash in the engine: ggml-hexagon.cpp:812: GGML_ASSERT(sess) failed) – Try the NPU again is in its settings'));
  await app.fill('#input', 'after a crash');
  await app.click('#send-btn');
  await expect(app.locator('.msg.assistant')).toHaveCount(4, { timeout: 15000 });
  await expect(app.locator('.msg.assistant').last()).toContainText('Hello from llama.cpp.', { timeout: 15000 });
  await openOnDevice(app);
  await expect(row.locator('.od-gpu-crashed')).toContainText('the NPU closed the app the last time');
  await expect(row.locator('.od-gpu-crashed')).toContainText('Android said: a crash in the engine: ggml-hexagon.cpp:812: GGML_ASSERT(sess) failed.');
  await expect(row.locator('.od-gpu-again')).toHaveText('Try the NPU again');
  await app.locator('#od-now .ghost-btn', { hasText: 'Let it go' }).click();
  await row.locator('.od-gpu-again').click();
  await expect(app.locator('#toast')).toContainText('K2 Horizon 3.7B tries the NPU with the next reply');
  expect(await app.evaluate(() => globalThis.__calls.retries.length)).toBe(2);
  await expect(row.locator('.od-gpu-again')).toHaveCount(0);
  // set to the GPU now: no NPU note there
  await runs.locator('select').selectOption('gpu');
  await expect(row.locator('.od-gpu-crashed')).toHaveCount(0);
});

// decision 309: a GGUF on the phone's GPU (llama.cpp's OpenCL backend for Adreno), and the CPU when the phone has none
test('a GGUF set to run on the GPU: sent with the GPU asked for, said where it runs, and said when it fell back to the CPU', async ({ app }) => {
  await app.addInitScript(fakes);
  await app.reload();
  await app.waitForSelector('body[data-ready="1"]');
  await openOnDevice(app);
  const row = app.locator('#od-gguf-list .od-row[data-id="k2-horizon-3.7b"]');
  await row.locator('.od-acts .ghost-btn').click();
  await expect(row).toContainText('on this phone', { timeout: 5000 });
  await row.locator('.od-gear').click();
  const runs = row.locator('.od-set .od-set-row', { hasText: 'Runs on' });
  await expect(runs.locator('option')).toHaveText(['CPU (default)', 'GPU (Snapdragon Adreno), else the CPU', 'NPU (Snapdragon, experimental), else the CPU']);
  // the badge says where it is set to run (decision 337)
  await expect(row.locator('.od-where')).toHaveText('CPU');
  await runs.locator('select').selectOption('gpu');
  await expect(row.locator('.od-tuned')).toContainText('GPU');
  await expect(row.locator('.od-where')).toHaveText('GPU');
  await expect(row.locator('.od-where')).toHaveAttribute('title', /Set to the GPU/);
  // choosing the GPU asks the engine to try it again for a model the GPU once closed the app with (decision 309 review)
  expect(await app.evaluate(() => globalThis.__calls.retries)).toEqual(['k2-horizon-3.7b.gguf']);
  await row.locator('.primary-btn').click();
  await app.fill('#input', 'hi there');
  await app.click('#send-btn');
  await expect(app.locator('.msg.assistant').last()).toContainText('Hello from llama.cpp.', { timeout: 15000 });
  expect(await app.evaluate(() => globalThis.__calls.chats.at(-1))).toMatchObject({ name: 'k2-horizon-3.7b.gguf', backend: 'gpu' });
  // decision 353: under the reply, the engine's own figures, as a server's reply shows its usage
  await expect(app.locator('.msg.assistant').last().locator('.act-meta')).toHaveText('20 in · 3 out · 10.0 tok/s · read 120 tok/s · GPU');
  // decision 399: the context chip is the engine's own count (the prompt it read + the reply), not an estimate
  await expect(app.locator('#ctx-btn')).toHaveText(/^23 \//);
  await openOnDevice(app);
  await expect(app.locator('#od-now')).toContainText('In memory: K2 Horizon 3.7B · on the GPU (QUALCOMM Adreno(TM) 830)');
  await app.click('#models-sheet [data-close]');
  // a phone llama.cpp cannot use the GPU of: the reply comes from the CPU, and that is said once
  await app.evaluate(() => (globalThis.__noGpu = 'too big for the GPU: it needs about 9.1 GB and the GPU has about 6.2 GB free'));
  await app.fill('#input', 'again');
  await app.click('#send-btn');
  await expect(app.locator('.msg.assistant').last()).toContainText('Hello from llama.cpp.', { timeout: 15000 });
  await expect(app.locator('#toast')).toContainText('K2 Horizon 3.7B runs on the CPU: too big for the GPU: it needs about 9.1 GB and the GPU has about 6.2 GB free');
  await openOnDevice(app);
  await expect(app.locator('#od-now')).toContainText('In memory: K2 Horizon 3.7B · on the CPU');
  await expect(row.locator('.od-gpu-again')).toHaveCount(0); // not for a GPU that is too small
  // decision 341: kept on the CPU because the GPU once closed the app – the GPU is chosen already, so its ⚙ offers to try again
  await app.click('#models-sheet [data-close]');
  // decision 345: with what Android said ended the app
  await app.evaluate(() => (globalThis.__noGpu = 'the GPU closed the app the last time this model ran on it (Android: a crash in the engine: ggml-opencl.cpp:4321: GGML_ASSERT(ne00 % 32 == 0) failed) – Try the GPU again is in its settings'));
  await app.fill('#input', 'after a crash');
  await app.click('#send-btn');
  await expect(app.locator('.msg.assistant')).toHaveCount(3, { timeout: 15000 });
  await expect(app.locator('.msg.assistant').last()).toContainText('Hello from llama.cpp.', { timeout: 15000 });
  await openOnDevice(app);
  await expect(row.locator('.od-gpu-crashed')).toContainText('the GPU closed the app the last time');
  await expect(row.locator('.od-gpu-crashed')).toContainText('Android said: a crash in the engine: ggml-opencl.cpp:4321: GGML_ASSERT(ne00 % 32 == 0) failed.');
  // still offered once the model is let go of (341 review)
  await app.locator('#od-now .ghost-btn', { hasText: 'Let it go' }).click();
  await expect(app.locator('#od-now')).toContainText('No text model in memory');
  await expect(row.locator('.od-gpu-again')).toBeVisible();
  await row.locator('.od-gpu-again').click();
  expect(await app.evaluate(() => globalThis.__calls.retries)).toEqual(['k2-horizon-3.7b.gguf', 'k2-horizon-3.7b.gguf']);
  await expect(app.locator('#toast')).toContainText('K2 Horizon 3.7B tries the GPU with the next reply');
  await expect(app.locator('#od-now')).toContainText('No text model in memory');
  await expect(row.locator('.od-gpu-again')).toHaveCount(0); // tried again: forgotten
  await app.evaluate(() => (globalThis.__noGpu = ''));
  // decision 351: the app closed while the helper ran on the GPU with it – the model keeps the GPU, without the helper
  await app.evaluate(() => (globalThis.__gpuLine = 'gpu (QUALCOMM Adreno(TM) 830) (without its helper model: the app closed while it ran on the GPU with it (Android: a crash in the engine: ggml-opencl.cpp:1401: GGML_ASSERT(0) failed (after: ggml_opencl: clEnqueueNDRangeKernel error -54 = CL_INVALID_WORK_GROUP_SIZE)) – Try the GPU again is in its settings)'));
  await app.click('#models-sheet [data-close]');
  await app.fill('#input', 'after the helper crashed');
  await app.click('#send-btn');
  await expect(app.locator('.msg.assistant')).toHaveCount(4, { timeout: 15000 });
  await expect(app.locator('#toast')).toContainText('K2 Horizon 3.7B runs on the GPU without its helper model');
  await openOnDevice(app);
  // the in-memory line names the GPU, not the note after it (351 review)
  await expect(app.locator('#od-now')).toContainText('In memory: K2 Horizon 3.7B · on the GPU (QUALCOMM Adreno(TM) 830)');
  await expect(app.locator('#od-now')).not.toContainText('without its helper');
  await expect(row.locator('.od-gpu-crashed')).toContainText('It runs on the GPU without its helper model');
  await expect(row.locator('.od-gpu-crashed')).toContainText('Android said: a crash in the engine: ggml-opencl.cpp:1401: GGML_ASSERT(0) failed (after: ggml_opencl: clEnqueueNDRangeKernel error -54 = CL_INVALID_WORK_GROUP_SIZE).');
  await row.locator('.od-gpu-again').click();
  expect(await app.evaluate(() => globalThis.__calls.retries.length)).toBe(3);
  await expect(app.locator('#toast')).toContainText('K2 Horizon 3.7B tries its helper on the GPU with the next reply');
  await expect(row.locator('.od-gpu-again')).toHaveCount(0);
  await app.evaluate(() => (globalThis.__gpuLine = ''));
  // set back to the CPU: asked for the CPU
  await app.click('#models-sheet [data-close]');
  await openOnDevice(app);
  await row.locator('.od-set .od-set-row', { hasText: 'Runs on' }).locator('select').selectOption('');
  await expect(row.locator('.od-where')).toHaveText('CPU');
  await app.click('#models-sheet [data-close]');
  await app.fill('#input', 'once more');
  await app.click('#send-btn');
  await expect(app.locator('.msg.assistant')).toHaveCount(5, { timeout: 15000 });
  await expect(app.locator('.msg.assistant').last()).toContainText('Hello from llama.cpp.', { timeout: 15000 });
  expect(await app.evaluate(() => globalThis.__calls.chats.at(-1).backend)).toBe('cpu');
});

// decision 347: a Gemma 4 GGUF gets Google's helper model, which guesses ahead for it
test('a Gemma 4 E2B GGUF: its helper model downloaded from its ⚙, tried by the speed test, and used in a chat', async ({ app }) => {
  const sha = 'a'.repeat(64);
  await app.route('https://huggingface.co/api/models?**', (r) => r.fulfill({ json: [{ id: 'acme/gemma-4-E2B-it-abliterated-GGUF', downloads: 500 }], headers: { 'access-control-allow-origin': '*' } }));
  await app.route('https://huggingface.co/api/models/acme/gemma-4-E2B-it-abliterated-GGUF?blobs=true', (r) =>
    r.fulfill({ headers: { 'access-control-allow-origin': '*' }, json: { sha: 'b'.repeat(40), cardData: { license: 'gemma' }, gguf: { architecture: 'gemma4' }, siblings: [{ rfilename: 'gemma-4-E2B-it-abliterated-Q4_0.gguf', lfs: { sha256: sha, size: 2800000000 } }] } }),
  );
  await app.addInitScript(fakes);
  await app.addInitScript(() => (globalThis.__arch = 'gemma4'));
  await app.reload();
  await app.waitForSelector('body[data-ready="1"]');
  await openOnDevice(app);
  await app.fill('#od-hf-q', 'gemma 4 e2b');
  await app.press('#od-hf-q', 'Enter');
  await app.locator('.od-hf-repo', { hasText: 'acme/gemma-4-E2B-it-abliterated-GGUF' }).click();
  await app.locator('.od-hf-file .primary-btn').click();
  const row = app.locator('#od-gguf-list .od-row[data-id="hf-aaaaaaaaaaaa"]');
  await expect(row).toContainText('on this phone', { timeout: 5000 });
  // its ⚙ offers the E2B helper: a pinned, checked file from ggml-org
  await row.locator('.od-gear').click();
  const get = row.locator('.od-helper button', { hasText: 'Download the Gemma 4 E2B helper' });
  await expect(get).toBeVisible();
  await get.click();
  await expect(row.locator('.od-helper .od-set-row', { hasText: 'Helper model' })).toBeVisible({ timeout: 5000 });
  const dl = await app.evaluate(() => globalThis.__calls.downloads.at(-1));
  expect(dl).toMatchObject({ id: 'helper-gemma4-e2b', name: 'helper-gemma4-e2b.gguf', size: 97817696, sha256: 'c4fba8d43b40c9fab8c3db15ca6ef00fd28192208753f1f038269c176437068a' });
  expect(dl.url).toBe('https://huggingface.co/ggml-org/gemma-4-E2B-it-GGUF/resolve/2a8538c2e2d4687953a86c422c7c623cfd022880/mtp-gemma-4-E2B-it-Q8_0.gguf');
  // the speed test tries it: 2, 3 and 4 ahead with the helper, the fastest kept
  await row.locator('.od-speed').click();
  await expect(row.locator('.od-mtp')).toContainText('Helper model: on, guessing 3 ahead – 15.0 tokens/s with it', { timeout: 8000 });
  const tried = await app.evaluate(() => globalThis.__calls.chats.filter((c) => c.draft).map((c) => c.helper));
  expect(tried.length).toBeGreaterThan(0);
  expect(tried.every((h) => h === 'helper-gemma4-e2b.gguf')).toBe(true);
  // a chat: guessing 3 ahead with the helper
  await row.locator('.primary-btn').click();
  await app.fill('#input', 'hi there');
  await app.click('#send-btn');
  await expect(app.locator('.msg.assistant').last()).toContainText('Hello from llama.cpp.', { timeout: 15000 });
  expect(await app.evaluate(() => globalThis.__calls.chats.at(-1))).toMatchObject({ name: 'hf-aaaaaaaaaaaa.gguf', draft: 3, helper: 'helper-gemma4-e2b.gguf' });
  // switched off in its ⚙: no guessing, no helper
  await openOnDevice(app);
  // its ⚙ is still open from before (a second click would close it)
  if (!(await row.locator('.od-set').isVisible())) await row.locator('.od-gear').click();
  await row.locator('.od-helper .od-set-row', { hasText: 'Helper model' }).locator('select').selectOption('off');
  await app.keyboard.press('Escape');
  await app.evaluate(() => document.querySelectorAll('.sheet.open').forEach((x) => x.querySelector('[data-close]')?.click()));
  await app.fill('#input', 'again');
  await app.click('#send-btn');
  await expect(app.locator('.msg.assistant')).toHaveCount(2, { timeout: 15000 });
  expect(await app.evaluate(() => globalThis.__calls.chats.at(-1))).toMatchObject({ draft: 0, helper: '' });
});

// decision 544: a GGUF's ⚙ lists its repo's helper and vision files (and ggml-org's smaller Gemma 4 one); with a vision
// file on the phone the model takes pictures, and they go to the engine as files
test("a GGUF's ⚙ shows its repo's helper and vision files; with a vision file its chat sends pictures", async ({ app }) => {
  const repo = 'acme/Huihui-gemma-4-E2B-it-abliterated-GGUF';
  const PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAIAAAD91JpzAAAAFklEQVR4nGP4z8DAwMDAxMDAwMDAAAANHQEDK+mmyAAAAABJRU5ErkJggg==';
  await app.route('https://huggingface.co/api/models?**', (r) => r.fulfill({ json: [{ id: repo, downloads: 500 }], headers: { 'access-control-allow-origin': '*' } }));
  await app.route(`https://huggingface.co/api/models/${repo}?blobs=true`, (r) =>
    r.fulfill({
      headers: { 'access-control-allow-origin': '*' },
      json: {
        sha: 'b'.repeat(40),
        cardData: { license: 'apache-2.0' },
        gguf: { architecture: 'gemma4' },
        siblings: [
          { rfilename: 'Huihui-gemma-4-E2B-it-abliterated-Q4_K.gguf', lfs: { sha256: 'a'.repeat(64), size: 3400000000 } },
          { rfilename: 'mmproj-model-bf16.gguf', lfs: { sha256: 'd'.repeat(64), size: 986833408 } },
          { rfilename: 'mtp-ggml-model-bf16.gguf', lfs: { sha256: 'f'.repeat(64), size: 170211808 } },
        ],
      },
    }),
  );
  await app.addInitScript(fakes);
  await app.reload();
  await app.waitForSelector('body[data-ready="1"]');
  await openOnDevice(app);
  await app.fill('#od-hf-q', 'gemma 4 e2b');
  await app.press('#od-hf-q', 'Enter');
  await app.locator('.od-hf-repo', { hasText: repo }).click();
  // the search names the two files for what they are, and suggests the model
  await expect(app.locator('.od-hf-file', { hasText: 'mmproj-model-bf16.gguf · vision: lets the models here read pictures' })).toBeVisible();
  await app.locator('.od-hf-file .primary-btn').click();
  const row = app.locator('#od-gguf-list .od-row[data-id="hf-aaaaaaaaaaaa"]');
  await expect(row).toContainText('on this phone', { timeout: 5000 });
  // its ⚙: the repo's vision and helper files, and ggml-org's E2B vision file
  await row.locator('.od-gear').click();
  const extras = row.locator('.od-repo-extras');
  await expect(extras.locator('.od-repo-file[data-kind="vision"]', { hasText: 'mmproj-model-bf16.gguf' })).toBeVisible({ timeout: 5000 });
  await expect(extras.locator('.od-repo-file[data-kind="helper"]', { hasText: 'mtp-ggml-model-bf16.gguf' })).toBeVisible();
  const ggml = extras.locator('.od-repo-file[data-kind="vision"]', { hasText: 'mmproj-gemma-4-E2B-it-Q8_0.gguf' });
  await expect(ggml).toContainText('half the size');
  await expect(extras.locator('.od-vision-state')).toContainText('does not see pictures');
  await ggml.locator('button', { hasText: 'Download' }).click();
  await expect(row.locator('.od-vision-state')).toContainText('Reads pictures in the chat with Gemma 4 E2B vision', { timeout: 5000 });
  const dl = await app.evaluate(() => globalThis.__calls.downloads.at(-1));
  expect(dl).toMatchObject({ id: 'vision-gemma4-e2b', name: 'vision-gemma4-e2b.gguf', size: 557368096, sha256: '042cc2561806cd3b5cb5efb25cab76911e3100c43cc09d854904f921924b1429' });
  expect(dl.url).toBe('https://huggingface.co/ggml-org/gemma-4-E2B-it-GGUF/resolve/2a8538c2e2d4687953a86c422c7c623cfd022880/mmproj-gemma-4-E2B-it-Q8_0.gguf');
  // its card in the list says what it is for
  await expect(app.locator('#od-gguf-list .od-row[data-id="vision-gemma4-e2b"] .od-extra-for')).toContainText('Reads pictures for: Huihui-gemma-4-E2B-it-abliterated-Q4_K');
  // a chat with a picture: the picture goes as a file, with the vision file's name
  await row.locator('.primary-btn', { hasText: 'Use this model' }).click();
  await app.setInputFiles('#file-input', { name: 'cat.png', mimeType: 'image/png', buffer: Buffer.from(PNG, 'base64') });
  await app.fill('#input', 'what is this?');
  await app.click('#send-btn');
  await expect(app.locator('.msg.assistant').last()).toContainText('Hello from llama.cpp.', { timeout: 15000 });
  const sent = await app.evaluate(() => globalThis.__calls.chats.at(-1));
  expect(sent.vision).toBe('vision-gemma4-e2b.gguf');
  const last = sent.messages.at(-1);
  expect(last.images).toHaveLength(1);
  expect(last.images[0]).toMatch(/^[A-Za-z0-9+/=]{20,}$/); // the file, not a data: address
  expect(last.content).toContain('what is this?');
});

// decision 348: a thinking budget set in a GGUF's ⚙ goes with a reply that thinks, and not with one that does not
test('a GGUF with a thinking budget: said under its name, sent when 🧠 is on, not when off', async ({ app }) => {
  await app.addInitScript(fakes);
  await app.reload();
  await app.waitForSelector('body[data-ready="1"]');
  await openOnDevice(app);
  const row = app.locator('#od-gguf-list .od-row[data-id="k2-horizon-3.7b"]');
  await row.locator('.od-acts .ghost-btn').click();
  await expect(row).toContainText('on this phone', { timeout: 5000 });
  await row.locator('.od-gear').click();
  const budget = row.locator('.od-set .od-set-row', { hasText: 'Thinking budget' });
  await expect(budget.locator('option')).toHaveText(['No limit (default)', '256 tokens', '512 tokens', '1K tokens', '2K tokens']);
  await budget.locator('select').selectOption('512');
  await expect(row.locator('.od-tuned')).toContainText('thinking up to 512 tokens');
  await row.locator('.primary-btn').click();
  // 🧠 off: no budget
  await app.fill('#input', 'hi there');
  await app.click('#send-btn');
  await expect(app.locator('.msg.assistant').last()).toContainText('Hello from llama.cpp.', { timeout: 15000 });
  expect(await app.evaluate(() => globalThis.__calls.chats.at(-1))).toMatchObject({ name: 'k2-horizon-3.7b.gguf', thinking: false, thinkBudget: -1 });
  // 🧠 on: the budget goes with it
  await app.click('#effort-btn');
  await app.click('#choose-list .menu-item:has(> span:text-is("On"))');
  await expect(app.locator('#effort-btn')).toHaveText('🧠 on');
  await app.fill('#input', 'think first');
  await app.click('#send-btn');
  await expect(app.locator('.msg.assistant')).toHaveCount(2, { timeout: 15000 });
  expect(await app.evaluate(() => globalThis.__calls.chats.at(-1))).toMatchObject({ name: 'k2-horizon-3.7b.gguf', thinking: true, thinkBudget: 512 });
});

// decision 349: guesses taken from the chat itself – on by default, off in a GGUF's ⚙
test('a GGUF guesses from the chat by default; switched off in its ⚙, it does not', async ({ app }) => {
  await app.addInitScript(fakes);
  await app.reload();
  await app.waitForSelector('body[data-ready="1"]');
  await openOnDevice(app);
  const row = app.locator('#od-gguf-list .od-row[data-id="k2-horizon-3.7b"]');
  await row.locator('.od-acts .ghost-btn').click();
  await expect(row).toContainText('on this phone', { timeout: 5000 });
  await row.locator('.primary-btn').click();
  await app.fill('#input', 'hi there');
  await app.click('#send-btn');
  await expect(app.locator('.msg.assistant').last()).toContainText('Hello from llama.cpp.', { timeout: 15000 });
  expect(await app.evaluate(() => globalThis.__calls.chats.at(-1))).toMatchObject({ name: 'k2-horizon-3.7b.gguf', ngram: 16 });
  await openOnDevice(app);
  if (!(await row.locator('.od-set').isVisible())) await row.locator('.od-gear').click();
  const pick = row.locator('.od-set .od-set-row', { hasText: 'Guesses from the chat' });
  await expect(pick.locator('option')).toHaveText(['On (default)', 'Off']);
  await pick.locator('select').selectOption('off');
  await expect(row.locator('.od-tuned')).toContainText('no guesses from the chat');
  await app.click('#models-sheet [data-close]');
  await app.fill('#input', 'again');
  await app.click('#send-btn');
  await expect(app.locator('.msg.assistant')).toHaveCount(2, { timeout: 15000 });
  expect(await app.evaluate(() => globalThis.__calls.chats.at(-1))).toMatchObject({ name: 'k2-horizon-3.7b.gguf', ngram: 0 });
});

// decision 353 review: a reply cut at its length and continued on its own counts both parts
test("a GGUF reply continued after its length limit: the line under it counts both parts", async ({ app }) => {
  await app.addInitScript(fakes);
  await app.reload();
  await app.waitForSelector('body[data-ready="1"]');
  await openOnDevice(app);
  const row = app.locator('#od-gguf-list .od-row[data-id="k2-horizon-3.7b"]');
  await row.locator('.od-acts .ghost-btn').click();
  await expect(row).toContainText('on this phone', { timeout: 5000 });
  await row.locator('.primary-btn').click();
  await app.evaluate(() => (globalThis.__cutOnce = true));
  await app.fill('#input', 'hi there');
  await app.click('#send-btn');
  // 3 tokens each part, at 10 tok/s; 20 prompt tokens each
  await expect(app.locator('.msg.assistant').last().locator('.act-meta')).toHaveText('40 in · 6 out · 10.0 tok/s · read 120 tok/s · CPU', { timeout: 15000 });
  // it goes on inside its own reply, nothing put between (decision 603: it was asked to in a new turn of yours)
  await expect(app.locator('.msg.assistant').last()).toContainText('Hello from llama.cpp.Hello from llama.cpp.');
  expect(await app.evaluate(() => globalThis.__calls.chats.at(-1).messages.at(-1))).toMatchObject({ role: 'assistant', content: 'Hello from llama.cpp.' });
});

// decision 436: a mixture of experts bigger than the phone's RAM is offered – it runs on the CPU from storage
test('a mixture-of-experts GGUF bigger than the RAM: offered, marked as running from storage', async ({ app }) => {
  const GB = 1024 ** 3;
  await app.route('https://huggingface.co/api/models?**', (r) => r.fulfill({ json: [{ id: 'acme/Qwen3-30B-A3B-GGUF', downloads: 900 }], headers: { 'access-control-allow-origin': '*' } }));
  await app.route('https://huggingface.co/api/models/acme/Qwen3-30B-A3B-GGUF?blobs=true', (r) =>
    r.fulfill({
      headers: { 'access-control-allow-origin': '*' },
      json: {
        sha: 'b'.repeat(40),
        cardData: { license: 'apache-2.0' },
        gguf: { architecture: 'qwen3moe' },
        siblings: [
          { rfilename: 'Qwen3-30B-A3B-Q2_K.gguf', lfs: { sha256: '9'.repeat(64), size: 10 * GB } },
          { rfilename: 'Qwen3-30B-A3B-Q4_K_M.gguf', lfs: { sha256: '8'.repeat(64), size: Math.round(18.6 * GB) } },
        ],
      },
    }),
  );
  await app.addInitScript(fakes);
  await app.reload();
  await app.waitForSelector('body[data-ready="1"]');
  await openOnDevice(app);
  await app.fill('#od-hf-q', 'qwen3 30b');
  await app.press('#od-hf-q', 'Enter');
  await app.locator('.od-hf-repo', { hasText: 'acme/Qwen3-30B-A3B-GGUF' }).click();
  // 7.6 GB of RAM: the 10 GB Q2_K runs from storage (7.5 GB with Android's share, decision 437), the 18.6 GB Q4_K_M
  // (10 GB) is too big even so
  const files = app.locator('.od-hf-file');
  await expect(files).toHaveCount(2);
  await expect(files.first()).toContainText('Q2_K');
  await expect(files.first()).toContainText('suggested · runs from storage (slower)');
  await expect(files.last()).toContainText('too big for this phone');
  await files.first().locator('.primary-btn').click();
  const row = app.locator('#od-gguf-list .od-row[data-id="hf-999999999999"]');
  await expect(row).toContainText('on this phone', { timeout: 5000 });
  await expect(row.locator('.od-badge', { hasText: 'experts' })).toBeVisible();
  await expect(row.locator('.od-streams')).toContainText("Bigger than this phone's memory: it runs on the CPU");
  await expect(row.locator('.od-why')).toHaveCount(0);
});
