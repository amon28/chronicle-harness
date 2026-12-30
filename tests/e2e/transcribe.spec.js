import { test, expect, lastRequest } from './helpers.js';

// 🎙 Transcribe audio (decision 421): a recording → text on the phone, then translated by any model. The native engine
// (AsrPlugin + Qwen3-ASR) is a stand-in here; it was checked on a computer with the real model (host-test/asr_test).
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
      if (me.steady) for (let i = 0; i < 40; i++) said[i] = [i * 2, i * 2 + 2, `Piece ${i + 1}.`];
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

const open = async (app) => {
  await app.click('#menu-btn');
  await app.click('#open-settings');
  await app.click('#open-transcribe');
  await expect(app.locator('#asr-sheet')).toHaveClass(/open/);
};

test.describe('with the speech model on the phone', () => {
  test.use({ appSettings: { ondevice: { installed: { 'asr-qwen3-0.6b': { at: 1, bytes: 1019142080 } } } } });

  test('a picked recording is transcribed piece by piece, saved, and kept for later', async ({ app }) => {
    await app.addInitScript(fakeAsr);
    await app.reload();
    await app.waitForSelector('body[data-ready="1"]');
    await open(app);
    await expect(app.locator('#asr-get')).toBeHidden();
    await expect(app.locator('#asr-model-row')).toBeHidden(); // one model: no choice to make
    await expect(app.locator('#asr-start')).toBeDisabled();
    await app.click('#asr-pick');
    await expect(app.locator('#asr-file-name')).toHaveText('interview.m4a');
    await expect(app.locator('#asr-file-sub')).toHaveText('1:15 · 3.0 MB · about 1 min to transcribe');
    await app.selectOption('#asr-lang', 'English');
    // what the recording is (decision 423): Talk by default; each kind says what it changes
    await expect(app.locator('#asr-kind')).toHaveValue('talk');
    await expect(app.locator('#asr-kind-hint')).toContainText('1.7B');
    await app.selectOption('#asr-kind', 'soft');
    await expect(app.locator('#asr-kind-hint')).toContainText('+40 dB');
    await app.fill('#asr-words', '  Alex,   Kubernetes ');
    await app.click('#asr-start');
    await expect(app.locator('#asr-status')).toContainText('Done: 1:15 of audio', { timeout: 5000 });
    const call = await app.evaluate(() => globalThis.__ocmAsr.calls[0]);
    expect(call).toMatchObject({ source: 'content://media/rec1', folder: 'asr-qwen3-0.6b', language: 'English', kind: 'soft', words: 'Alex, Kubernetes' });
    // the silent piece is left out
    await expect(app.locator('#asr-out')).toHaveText('Good morning, everyone. Thanks for coming.\n\nLet us start with the budget.');
    await app.check('#asr-times');
    await expect(app.locator('#asr-out')).toHaveText('[0:00] Good morning, everyone. Thanks for coming.\n\n[0:55] Let us start with the budget.');
    // subtitles
    const [dl] = await Promise.all([app.waitForEvent('download'), app.click('#asr-srt')]);
    expect(dl.suggestedFilename()).toBe('interview.srt');
    const srt = await (await dl.createReadStream()).toArray().then((b) => Buffer.concat(b).toString('utf8'));
    expect(srt).toContain('1\n00:00:00,000 --> 00:00:28,500\nGood morning, everyone. Thanks for coming.');
    expect(srt).toContain('2\n00:00:55,000 --> 00:01:15,000\nLet us start with the budget.');
    // kept: it is in the list of earlier transcripts after a restart, and opens again
    await app.reload();
    await app.waitForSelector('body[data-ready="1"]');
    await open(app);
    await expect(app.locator('#asr-result')).toBeHidden();
    await expect(app.locator('#asr-hist .asr-hist-item')).toHaveCount(1);
    await expect(app.locator('#asr-hist .asr-hist-item')).toContainText('interview.m4a');
    await expect(app.locator('#asr-hist .asr-hist-item')).toContainText('Good morning, everyone');
    await app.click('#asr-hist .asr-hist-item .menu-item');
    await expect(app.locator('#asr-out')).toContainText('[0:55] Let us start with the budget.');
  });

  // pieces that kept coming put the saving off for ever: closed by Android, a recording heard for minutes left nothing
  test('is kept while pieces keep coming: the first at once, then every few seconds', async ({ app }) => {
    await app.addInitScript(fakeAsr);
    /** Starts one, and the app is gone after this many pieces → how many of them are in the newest transcript then. */
    const cutAfter = async (n) => {
      await app.reload();
      await app.waitForSelector('body[data-ready="1"]');
      await app.evaluate(() => Object.assign(globalThis.__ocmAsr, { steady: true, slowMs: 1200 }));
      await open(app);
      await app.click('#asr-pick');
      await app.click('#asr-start');
      await expect(app.locator('#asr-out')).toContainText(`Piece ${n}.`, { timeout: 20000 });
      await app.waitForTimeout(300);
      await app.reload();
      await app.waitForSelector('body[data-ready="1"]');
      await open(app);
      await app.locator('#asr-hist .asr-hist-item .menu-item').first().click();
      return ((await app.locator('#asr-out').textContent()).match(/Piece/g) || []).length;
    };
    expect(await cutAfter(1)).toBe(1);
    expect(await cutAfter(7)).toBeGreaterThanOrEqual(5);
  });

  test('translated by the chosen model, its time marks kept – into subtitles too', async ({ app, request }) => {
    await app.addInitScript(fakeAsr);
    await app.reload();
    await app.waitForSelector('body[data-ready="1"]');
    await open(app);
    await app.click('#asr-pick');
    await app.click('#asr-start');
    await expect(app.locator('#asr-status')).toContainText('Done', { timeout: 5000 });
    await app.fill('#asr-to', 'Filipino');
    await app.click('#asr-tr-go');
    await expect(app.locator('#asr-tr-status')).toHaveText('Translated into Filipino.');
    const req = await lastRequest(request);
    expect(req.model).toBe('glm-5.3'); // the chat's model, the first choice
    expect(req.messages[0].content).toMatch(/^You translate transcripts of recorded speech from English into Filipino/);
    expect(req.messages[1].content).toBe('[0:00] Good morning, everyone. Thanks for coming.\n\n[0:55] Let us start with the budget.');
    // shown without the marks unless Times is on
    await expect(app.locator('#asr-tr-out')).toHaveText('TR: Good morning, everyone. Thanks for coming.\n\nTR: Let us start with the budget.');
    await app.check('#asr-times');
    await expect(app.locator('#asr-tr-out')).toHaveText('[0:00] TR: Good morning, everyone. Thanks for coming.\n\n[0:55] TR: Let us start with the budget.');
    const [dl] = await Promise.all([app.waitForEvent('download'), app.click('#asr-tr-srt')]);
    expect(dl.suggestedFilename()).toBe('interview (Filipino).srt');
    // remembered with the transcript
    await app.reload();
    await app.waitForSelector('body[data-ready="1"]');
    await open(app);
    await expect(app.locator('#asr-hist .asr-hist-item')).toContainText('→ Filipino');
  });

  test('a translation the connection cut off is not called whole (decision 715)', async ({ app }) => {
    await app.addInitScript(fakeAsr);
    await app.reload();
    await app.waitForSelector('body[data-ready="1"]');
    await app.route('**/chat/completions', (route) => (route.request().method() === 'POST' ? route.fulfill({ status: 200, headers: { 'access-control-allow-origin': '*', 'content-type': 'text/event-stream' }, body: 'data: {"choices":[{"delta":{"content":"[0:00] Magandang um"}}]}\n\n' }) : route.continue()));
    await open(app);
    await app.click('#asr-pick');
    await app.click('#asr-start');
    await expect(app.locator('#asr-status')).toContainText('Done', { timeout: 5000 });
    await app.fill('#asr-to', 'Filipino');
    await app.click('#asr-tr-go');
    await expect(app.locator('#asr-tr-status')).toContainText('cut');
    await expect(app.locator('#asr-tr-status')).toContainText('Part 1');
  });

  test('Stop keeps what was transcribed; a shared recording opens the page with it', async ({ app }) => {
    await app.addInitScript(fakeAsr);
    await app.reload();
    await app.waitForSelector('body[data-ready="1"]');
    await app.evaluate(() => (globalThis.__ocmAsr.slowMs = 3000)); // long enough to close and open the page while it runs
    // shared from another app: only its address comes, and the page asks the engine how long it is
    await app.evaluate(() => globalThis.__ocmOnShare({ files: [{ name: 'voice note.opus', mime: 'audio/ogg', uri: 'content://whatsapp/voice1' }] }));
    await expect(app.locator('#asr-sheet')).toHaveClass(/open/);
    await expect(app.locator('#share-sheet')).not.toHaveClass(/open/);
    await expect(app.locator('#asr-file-name')).toHaveText('voice note.opus');
    await expect(app.locator('#asr-file-sub')).toContainText('0:40');
    await app.click('#asr-start');
    await expect(app.locator('#asr-out')).toContainText('Good morning', { timeout: 5000 });
    await expect(app.locator('#asr-pick')).toBeDisabled();
    // decision 471: in the list while it runs it is "transcribing…", and its ✕ does not pull it from under the job
    await app.waitForTimeout(2000); // it is saved 1.5 s after a piece; the next piece comes 3 s after the first
    await app.evaluate(() => document.querySelectorAll('#asr-sheet [data-close]').forEach((x) => x.click()));
    await open(app);
    const running = app.locator('#asr-hist .asr-hist-item', { hasText: 'voice note.opus' });
    await expect(running).toContainText('transcribing…');
    await running.locator('.icon-btn').click();
    await expect(app.locator('#toast')).toContainText('Stop it first, then delete it.');
    await app.click('#asr-stop');
    await expect(app.locator('#asr-status')).toContainText('Stopped at', { timeout: 5000 });
    expect(await app.evaluate(() => globalThis.__ocmAsr.calls[0].source)).toBe('content://whatsapp/voice1');
    await expect(app.locator('#asr-out')).toHaveText('Good morning, everyone. Thanks for coming.');
    await expect(app.locator('#asr-hist .asr-hist-item')).toContainText('stopped part-way');
    await expect(app.locator('#asr-start')).toBeVisible();
  });

  test('ask about it in a chat: a new chat with the transcript attached', async ({ app }) => {
    await app.addInitScript(fakeAsr);
    await app.reload();
    await app.waitForSelector('body[data-ready="1"]');
    await open(app);
    await app.click('#asr-pick');
    await app.click('#asr-start');
    await expect(app.locator('#asr-status')).toContainText('Done', { timeout: 5000 });
    await app.click('#asr-chat');
    await expect(app.locator('#asr-sheet')).not.toHaveClass(/open/);
    await expect(app.locator('#attachments')).toContainText('interview.txt');
    await expect(app.locator('#input')).toHaveAttribute('placeholder', /Ask about the recording/);
    // decision 471: the hint is for that chat only – another chat has the usual one
    await app.click('#menu-btn');
    await app.click('#drawer-new');
    await expect(app.locator('#input')).toHaveAttribute('placeholder', 'Message…');
  });
});

test('no speech model yet: the page offers Qwen\'s to download, and the Models page lists them with their engines', async ({ app }) => {
  await app.addInitScript(fakeAsr);
  await app.reload();
  await app.waitForSelector('body[data-ready="1"]');
  await open(app);
  await expect(app.locator('#asr-get')).toBeVisible();
  await expect(app.locator('#asr-main')).toBeHidden();
  await expect(app.locator('#asr-model-list .od-row')).toHaveCount(3);
  await expect(app.locator('#asr-model-list .od-row').first()).toContainText('Qwen3-ASR 0.6B');
  await expect(app.locator('#asr-model-list .od-row').first()).toContainText('972 MB');
  await expect(app.locator('#asr-model-list .od-row').nth(1)).toContainText('Qwen3-ASR 1.7B');
  await expect(app.locator('#asr-model-list .od-row').first().locator('button', { hasText: 'Download' })).toBeVisible();
  // the engine that runs each (decision 424)
  await expect(app.locator('#asr-model-list .od-row').first().locator('.od-engine')).toHaveText('llama.cpp');
  await expect(app.locator('#asr-model-list .od-row').nth(2)).toContainText('Qwen3-ASR 1.7B · LiteRT');
  await expect(app.locator('#asr-model-list .od-row').nth(2).locator('.od-engine')).toHaveText('LiteRT-LM');
  await expect(app.locator('#asr-model-list .od-row').nth(2).locator('.od-engine')).toHaveAttribute('title', /GPU/);
  // the 0.6B built for the 8 Elite's NPU (decision 426) writes wrong text there (461): not offered
  await expect(app.locator('#asr-model-list .od-row[data-id="asr-qwen3-0.6b-8elite"]')).toHaveCount(0);
  // the ones tuned for one language: On-device models, on its own Speech tab (decision 423)
  await app.click('#asr-more-models');
  await expect(app.locator('#asr-sheet')).not.toHaveClass(/open/);
  await expect(app.locator('#models-sheet')).toHaveClass(/open/);
  await expect(app.locator('#od-speech')).toBeVisible();
  await expect(app.locator('#od-text')).toBeHidden();
  await expect(app.locator('#models-sheet .od-tab.on')).toHaveText('Speech');
  await expect(app.locator('#od-asr-list .od-row')).toHaveCount(3);
  await expect(app.locator('#od-asr-lang-list .od-engine').first()).toHaveText('llama.cpp');
  await expect(app.locator('#od-asr-lang-list .od-row')).toHaveCount(12);
  await expect(app.locator('#od-asr-lang-list')).toContainText('Japanese anime and game voices');
  await expect(app.locator('#od-asr-lang-list')).toContainText('CC-BY-NC-4.0');
  await expect(app.locator('#od-text-list')).not.toContainText('Qwen3-ASR'); // not among the text models any more
  // every on-device row says what runs it: the .litertlm text models LiteRT-LM
  const engines = await app.locator('#od-text-list .od-row').evaluateAll((rows) => rows.map((r) => r.querySelector('.od-engine')?.textContent || ''));
  expect(engines.length).toBeGreaterThan(3);
  expect(engines.every((e) => e === 'LiteRT-LM' || e === 'llama.cpp')).toBe(true);
  expect(engines).toContain('LiteRT-LM');
  // and back to the page
  await app.click('#od-asr-open');
  await expect(app.locator('#models-sheet')).not.toHaveClass(/open/);
  await expect(app.locator('#asr-sheet')).toHaveClass(/open/);
  // 📴 Models in the page's head goes to the speech models too (decision 449)
  await app.click('#asr-models');
  await expect(app.locator('#asr-sheet')).not.toHaveClass(/open/);
  await expect(app.locator('#models-sheet .od-tab.on')).toHaveText('Speech');
});

test('in a browser (no app): the page says it runs in the Android app', async ({ app }) => {
  await open(app);
  await expect(app.locator('#asr-web')).toHaveText('Transcribing runs in the Android app.');
  await expect(app.locator('#asr-main')).toBeHidden();
  await expect(app.locator('#asr-get')).toBeHidden();
});

// decision 424: the 1.7B run by LiteRT-LM, on the CPU or the GPU
test.describe('with the LiteRT-LM speech model on the phone', () => {
  test.use({ appSettings: { ondevice: { installed: { 'asr-qwen3-0.6b': { at: 1, bytes: 1019142080 }, 'asr-qwen3-1.7b-litert': { at: 2, bytes: 2693267456 } } } } });

  test('Run on CPU or GPU, words to expect not sent, and the engine said when done', async ({ app }) => {
    await app.addInitScript(fakeAsr);
    await app.reload();
    await app.waitForSelector('body[data-ready="1"]');
    await open(app);
    await app.click('#asr-pick');
    // the llama.cpp model: the CPU or the NPU (decision 425), words to expect taken
    await app.selectOption('#asr-model', 'asr-qwen3-0.6b');
    await expect(app.locator('#asr-backend-row')).toBeVisible();
    await expect(app.locator('#asr-backend option')).toHaveText(['CPU', 'CPU + GPU for hearing', 'CPU + NPU for hearing (experimental)', 'NPU (experimental)']);
    await expect(app.locator('#asr-backend')).toHaveValue('cpu');
    await expect(app.locator('#asr-words')).toBeEnabled();
    await app.fill('#asr-words', 'Alex');
    // the LiteRT-LM one: CPU by default, GPU when chosen; its template has no place for words to expect
    await app.selectOption('#asr-model', 'asr-qwen3-1.7b-litert');
    await expect(app.locator('#asr-backend-row')).toBeVisible();
    await expect(app.locator('#asr-backend option')).toHaveText(['CPU', 'GPU']);
    await expect(app.locator('#asr-backend')).toHaveValue('cpu');
    await expect(app.locator('#asr-words')).toBeDisabled();
    await expect(app.locator('#asr-words')).toHaveAttribute('placeholder', /not used by the LiteRT model/);
    await app.selectOption('#asr-backend', 'gpu');
    await app.click('#asr-start');
    await expect(app.locator('#asr-status')).toContainText('Done: 1:15 of audio', { timeout: 5000 });
    await expect(app.locator('#asr-status')).toContainText('LiteRT-LM · GPU');
    let call = await app.evaluate(() => globalThis.__ocmAsr.calls[0]);
    expect(call).toMatchObject({ folder: 'asr-qwen3-1.7b-litert', runtime: 'litert', backend: 'gpu', words: '' });
    // the choice is kept; a GPU that cannot start is said
    await app.evaluate(() => (globalThis.__ocmAsr.gpuFails = true));
    await app.click('#asr-start');
    await expect(app.locator('#asr-status')).toContainText('The CPU ran it: the GPU could not start it.', { timeout: 5000 });
    await expect(app.locator('#asr-status')).toContainText('LiteRT-LM · CPU');
    // back on the llama.cpp model: its words go, and it runs on the CPU
    await app.selectOption('#asr-model', 'asr-qwen3-0.6b');
    await expect(app.locator('#asr-words')).toHaveValue('Alex');
    await app.click('#asr-start');
    await expect(app.locator('#asr-status')).toContainText('llama.cpp · CPU', { timeout: 5000 });
    call = await app.evaluate(() => globalThis.__ocmAsr.calls[2]);
    expect(call).toMatchObject({ folder: 'asr-qwen3-0.6b', runtime: 'llama', backend: 'cpu', words: 'Alex' });
    await app.selectOption('#asr-model', 'asr-qwen3-1.7b-litert');
    await expect(app.locator('#asr-backend')).toHaveValue('gpu');
  });
});

// decision 425: a llama.cpp speech model on the Snapdragon NPU (llama.cpp's Hexagon backend), the CPU when it will not
test.describe('a llama.cpp speech model on the NPU', () => {
  test.use({ appSettings: { ondevice: { installed: { 'asr-qwen3-0.6b': { at: 1, bytes: 1019142080 } } } } });

  test('NPU reaches the engine, the choice is kept, and a fallback says why', async ({ app }) => {
    await app.addInitScript(fakeAsr);
    await app.reload();
    await app.waitForSelector('body[data-ready="1"]');
    await open(app);
    await app.click('#asr-pick');
    await expect(app.locator('#asr-backend-row')).toBeVisible(); // one model, but where it runs is still a choice
    await expect(app.locator('#asr-backend')).toHaveAttribute('title', /experimental/);
    await app.selectOption('#asr-backend', 'npu');
    await app.fill('#asr-words', 'Alex');
    await app.click('#asr-start');
    await expect(app.locator('#asr-status')).toContainText('llama.cpp · NPU', { timeout: 5000 });
    expect(await app.evaluate(() => globalThis.__ocmAsr.calls[0])).toMatchObject({ runtime: 'llama', backend: 'npu', words: 'Alex' });
    await app.evaluate(() => (globalThis.__ocmAsr.npuFails = true));
    await app.click('#asr-start');
    await expect(app.locator('#asr-status')).toContainText('llama.cpp · CPU', { timeout: 5000 });
    await expect(app.locator('#asr-status')).toContainText('The CPU ran it: the NPU did not answer.');
    // kept after the page is closed and opened again
    await app.reload();
    await app.waitForSelector('body[data-ready="1"]');
    await open(app);
    await expect(app.locator('#asr-backend')).toHaveValue('npu');
  });
});

// decision 484: the text on the CPU, the audio heard on the GPU – the choice reaches the engine, the Done line says it,
// and a GPU that cannot take it says why
test.describe('hearing on the GPU', () => {
  test.use({ appSettings: { ondevice: { installed: { 'asr-qwen3-0.6b': { at: 1, bytes: 1019142080 } } } } });

  test('CPU + GPU for hearing reaches the engine, is named when done, and a fallback says why', async ({ app }) => {
    await app.addInitScript(fakeAsr);
    await app.reload();
    await app.waitForSelector('body[data-ready="1"]');
    await open(app);
    await app.click('#asr-pick');
    await app.selectOption('#asr-backend', 'gpu-hear');
    await app.click('#asr-start');
    await expect(app.locator('#asr-status')).toContainText('llama.cpp · CPU, heard on the GPU', { timeout: 5000 });
    expect(await app.evaluate(() => globalThis.__ocmAsr.calls[0])).toMatchObject({ runtime: 'llama', backend: 'gpu-hear' });
    await app.evaluate(() => (globalThis.__ocmAsr.gpuFails = true));
    await app.click('#asr-start');
    await expect(app.locator('#asr-status')).toContainText('The CPU ran it: the GPU could not take the audio part.', { timeout: 5000 });
    expect(await app.evaluate(() => localStorage.getItem('ocm.errlog') || '')).not.toContain('Speech on the GPU');
    // decision 562: the GPU's own process ended: said, and in the error log
    await app.evaluate(() => Object.assign(globalThis.__ocmAsr, { gpuFails: true, gpuDied: 'the GPU part failed – its process closed; llama.cpp said: error -54' }));
    await app.click('#asr-start');
    await expect(app.locator('#asr-status')).toContainText('The CPU ran it: the GPU part failed – its process closed; llama.cpp said: error -54.', { timeout: 5000 });
    await expect.poll(() => app.evaluate(() => localStorage.getItem('ocm.errlog') || '')).toContain('Speech on the GPU: the GPU part failed');
    // decision 563: with where it crashed, when Android kept a record of it
    await app.evaluate(() => Object.assign(globalThis.__ocmAsr, { gpuDied: 'the GPU part failed – its process closed', trace: '\nSIGSEGV at 0x0\n  #00 libc.so (memcpy+8)\n  #01 libCB.so (cl_enqueue+16)' }));
    await app.click('#asr-start');
    await expect(app.locator('#asr-status')).toContainText('its process closed (SIGSEGV at 0x0 – libCB.so (cl_enqueue+16)).', { timeout: 5000 });
  });
});

// decision 426: the 0.6B as LiteRT's graph built for the 8 Elite's NPU; 461: that build writes wrong text, so one on the
// phone is not picked to transcribe – its row says why and it can be deleted
test.describe("the speech model built for the 8 Elite's NPU", () => {
  test.use({ appSettings: { ondevice: { installed: { 'asr-qwen3-0.6b': { at: 1, bytes: 1019142080 }, 'asr-qwen3-0.6b-8elite': { at: 2, bytes: 1899558977 } } } } });

  test('on the phone: not picked, said to be not working, can be deleted; reading a file is still timed', async ({ app }) => {
    await app.addInitScript(fakeAsr);
    await app.reload();
    await app.waitForSelector('body[data-ready="1"]');
    await open(app);
    await app.click('#asr-pick');
    await expect(app.locator('#asr-model option')).toHaveText(['Qwen3-ASR 0.6B']);
    // how long reading the file took is said when it took a while, and while it reads, how fast (decision 457)
    await app.evaluate(() => (globalThis.__ocmAsr.readMs = 12400));
    await app.click('#asr-start');
    await expect(app.locator('#asr-status')).toContainText('Reading the file took 0:12.', { timeout: 5000 });
    // decision 472: where the engine's time went, and how many pieces it wrote at a time
    await app.evaluate(() => (globalThis.__ocmAsr.split = { audioMs: 12000, textMs: 30500, lanes: 4 }));
    await app.click('#asr-start');
    await expect(app.locator('#asr-status')).toContainText('Hearing the audio took 0:12, writing the text 0:30 (4 pieces at a time).', { timeout: 5000 });
    await app.evaluate(() => (globalThis.__ocmAsr.split = null));
    await app.evaluate(() => ((globalThis.__ocmAsr.readMs = 0), (globalThis.__ocmAsr.slowRead = true)));
    await app.click('#asr-start');
    await expect(app.locator('#asr-status')).toContainText(/Reading the file… 1:00 of 1:15 · \d+× its speed/, { timeout: 3000 });
    await expect(app.locator('#asr-status')).toContainText('Done:', { timeout: 5000 });
    expect(await app.evaluate(() => globalThis.__ocmAsr.calls.every((c) => c.folder === 'asr-qwen3-0.6b'))).toBe(true);
    // On-device models › Speech (its button by the model picker): why it is not used, and Delete – no Transcribe button
    await app.click('#asr-models');
    const row = app.locator('#od-asr-list .od-row[data-id="asr-qwen3-0.6b-8elite"]');
    await expect(row.locator('.od-broken')).toContainText('Not working: it writes wrong text');
    await expect(row.locator('.od-broken')).toContainText('Run on: NPU (experimental)');
    await expect(row.locator('button[aria-label="Delete"]')).toHaveCount(1);
    await expect(row.locator('button', { hasText: 'Transcribe' })).toHaveCount(0);
    await expect(app.locator('#od-asr-list .od-row[data-id="asr-qwen3-0.6b"] button', { hasText: 'Transcribe' })).toHaveCount(1);
  });
});

// decision 465: the 0.6B on LiteRT-LM Omni was taken out; a copy on the phone is said to be gone and can be deleted
test.describe('the 0.6B once run by LiteRT-LM Omni', () => {
  test.use({ appSettings: { ondevice: { installed: { 'asr-qwen3-0.6b': { at: 1, bytes: 1019142080 }, 'asr-qwen3-0.6b-litert': { at: 2, bytes: 959627232 } } } } });

  test('on the phone: not picked, said to be gone, can be deleted', async ({ app }) => {
    await app.addInitScript(fakeAsr);
    await app.reload();
    await app.waitForSelector('body[data-ready="1"]');
    await open(app);
    await expect(app.locator('#asr-model option')).toHaveText(['Qwen3-ASR 0.6B']);
    await app.click('#asr-models');
    const row = app.locator('#od-asr-list .od-row[data-id="asr-qwen3-0.6b-litert"]');
    await expect(row.locator('.od-broken')).toContainText('Chronicle no longer runs it');
    await expect(row.locator('button[aria-label="Delete"]')).toHaveCount(1);
    await expect(row.locator('button', { hasText: 'Transcribe' })).toHaveCount(0);
  });
});
