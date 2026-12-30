import { describe, expect, it } from 'vitest';
import { exitNotes, llamaDoing, nativeWhere, traceLine } from '../../src/exits.js';

// decision 406: why the app stopped, from Android's record, into the error log once
describe('exitNotes', () => {
  const fmt = (t) => `T${t}`;
  const r = {
    exits: [
      { at: 300, reason: 3, status: 0, importance: 100, rssKb: 1572864, desc: 'lmk' },
      { at: 200, reason: 6, importance: 100, pssKb: 900000, desc: 'Input dispatching timed out' },
      { at: 150, reason: 10, importance: 400 }, // swiped away: not said
      { at: 50, reason: 4, importance: 100 }, // already seen
    ],
    screen: '250 memory\n120 crashed\n',
  };

  it('says each new one, oldest first, and what was seen', () => {
    const { notes, seen } = exitNotes(r, 100, fmt);
    expect(notes).toEqual([
      "Chronicle's screen (its WebView) crashed at T120, and was started again.",
      'Chronicle stopped at T200: it was not answering (ANR), and Android closed it. It was in front and held 879 MB. Android: Input dispatching timed out',
      "Chronicle's screen (its WebView) was ended by Android to free memory at T250, and was started again.",
      'Chronicle stopped at T300: Android closed it to free memory. It was in front and held 1.5 GB. Android: lmk',
    ]);
    expect(seen).toBe(300);
  });

  it('says nothing twice, and nothing for an empty answer', () => {
    expect(exitNotes(r, 300, fmt)).toEqual({ notes: [], seen: 300, told: [] });
    expect(exitNotes(null, 5)).toEqual({ notes: [], seen: 5, told: [] });
  });

  it('a kill by signal 9 is said as such', () => {
    expect(exitNotes({ exits: [{ at: 9, reason: 2, status: 9, importance: 125 }] }, 0, fmt).notes[0]).toBe('Chronicle stopped at T9: it was killed (signal 9) – on many phones that is Android freeing memory. It was in the background, with its notification.');
  });

  it("a kill by Android 17's memory limit is named, by its reason or by its words, with what helps", () => {
    const say = (e, llama, dream) => exitNotes({ exits: [{ at: 9, status: 0, importance: 125, rssKb: 4404019, pid: 7, ...e }], llama, dream }, 0, fmt);
    const off = ' Android allows an app less memory while it is not on the screen.';
    const smaller = ' A smaller on-device model needs less.';
    const sooner = ' Models › Keep a model loaded after its reply can let it go sooner.';
    const text = `Chronicle stopped at T9: Android closed it because it used more memory than Android allows one app. It was in the background, with its notification and held 4.2 GB. Android: MemoryLimiter:AnonSwap.${off}`;
    expect(say({ reason: 17, desc: 'MemoryLimiter:AnonSwap' }).notes).toEqual([text]);
    expect(say({ reason: 13, desc: 'MemoryLimiter:AnonSwap' }).notes).toEqual([text]); // before 17 QPR2
    expect(say({ reason: 17 }).notes[0]).toBe(text.replace(' Android: MemoryLimiter:AnonSwap.', ''));
    // said at once when an on-device model was working
    const gemma = { pid: 7, model: 'Gemma', where: 'cpu', phase: 'writing' };
    const r = say({ reason: 17 }, [gemma]);
    expect(r.told).toEqual(['Chronicle closed while Gemma was writing its reply on the CPU: Android closed it because it used more memory than Android allows one app (the app held 4.2 GB). More in the error log.']);
    expect(r.notes[0]).toContain('The on-device model Gemma was writing its reply on the CPU.');
    // only what fits: the off-screen limit when it was off the screen, a smaller model when one was there, and letting it
    // go sooner when it only lay in memory
    const ends = (e, l, dream) => say({ reason: 17, ...e }, l, dream).notes[0].replace(/^.*?held 4\.2 GB\./, '');
    expect(ends({}, [gemma])).toBe(` The on-device model Gemma was writing its reply on the CPU.${off}${smaller}`);
    expect(ends({ importance: 100 }, [gemma])).toBe(` The on-device model Gemma was writing its reply on the CPU.${smaller}`);
    expect(ends({ importance: 400 }, [{ ...gemma, phase: 'in memory' }])).toBe(` The on-device model Gemma was in memory on the CPU, not working.${off}${smaller}${sooner}`);
    expect(ends({ importance: 100 })).toBe(''); // no model of the app's: a Linux build, say
    expect(ends({ importance: 200 })).toBe(''); // still visible, behind a dialog of another app
    expect(ends({ importance: 100 }, [{ ...gemma, pid: 8 }])).toBe(''); // another process's model
    expect(ends({ importance: 100 }, [], [{ pid: 7, model: 'Anima', phase: 'drawing' }])).toBe(' The image engine was drawing with Anima.');
    // OTHER for another reason, and another reason with such words, stay as they were
    expect(say({ reason: 13, desc: 'too many cached' }).notes[0]).toBe('Chronicle stopped at T9: it stopped (Android gave no reason). It was in the background, with its notification and held 4.2 GB. Android: too many cached');
    expect(say({ reason: 3, desc: 'MemoryLimiter' }).notes[0]).toContain('Android closed it to free memory');
    // the speech helper let go for memory is still nothing to report
    expect(say({ reason: 17, process: 'dev.chronicle.app:hear' }).notes).toEqual([]);
  });

  // decision 411: the Java stack trace the app noted goes with Android's "it crashed"
  const npe = [
    'java.lang.RuntimeException: java.lang.NullPointerException: Attempt to get length of null array',
    '\tat com.getcapacitor.Bridge.lambda$callPluginMethod$0(Bridge.java:769)',
    '\tat android.os.Handler.handleCallback(Handler.java:959)',
    'Caused by: java.lang.NullPointerException: Attempt to get length of null array',
    '\tat dev.chronicle.app.ModelStorePlugin.wipe(ModelStorePlugin.java:188)',
    '\tat dev.chronicle.app.ModelStorePlugin.remove(ModelStorePlugin.java:200)',
    '\tat java.lang.reflect.Method.invoke(Native Method)',
  ].join('\n');

  it('a trace in a line: the root cause, and the app\'s own frames first', () => {
    expect(traceLine(npe)).toEqual({
      what: 'java.lang.RuntimeException: java.lang.NullPointerException: Attempt to get length of null array – caused by java.lang.NullPointerException: Attempt to get length of null array',
      where: 'ModelStorePlugin.wipe(ModelStorePlugin.java:188) ← ModelStorePlugin.remove(ModelStorePlugin.java:200)',
    });
    expect(traceLine('java.lang.OutOfMemoryError\n\tat a.B.c(B.java:1)')).toEqual({ what: 'java.lang.OutOfMemoryError', where: 'a.B.c(B.java:1)' });
    expect(traceLine('')).toEqual({ what: 'an error', where: '' });
  });

  it('a crash carries its cause; a trace without Android\'s record, and a caught one, are said alone', () => {
    const { notes, seen } = exitNotes(
      {
        exits: [
          { at: 1000, reason: 4, importance: 100, rssKb: 112640, desc: 'crash', process: 'dev.chronicle.app' },
          { at: 3000, reason: 4, importance: 400, desc: 'crash' },
        ],
        java: [
          { at: 9000, thread: 'CapacitorPlugins', process: 'dev.chronicle.app', caught: true, trace: 'java.lang.IllegalStateException: boom\n\tat dev.chronicle.app.LocalDreamPlugin.stop(LocalDreamPlugin.java:5)' },
          { at: 990, thread: 'CapacitorPlugins', process: 'dev.chronicle.app', caught: false, trace: npe },
          { at: 5, thread: 'old', caught: false, trace: 'x' }, // seen already
        ],
      },
      100,
      fmt,
    );
    expect(notes).toEqual([
      'Chronicle stopped at T1000: it crashed. It was in front and held 110 MB. Android: crash. Cause: java.lang.RuntimeException: java.lang.NullPointerException: Attempt to get length of null array – caused by java.lang.NullPointerException: Attempt to get length of null array (thread CapacitorPlugins) at ModelStorePlugin.wipe(ModelStorePlugin.java:188) ← ModelStorePlugin.remove(ModelStorePlugin.java:200)',
      'Chronicle stopped at T3000: it crashed. It was in the background. Android: crash',
      "A call into Chronicle's Android side failed at T9000, and was stopped before it could close the app: java.lang.IllegalStateException: boom (thread CapacitorPlugins) at LocalDreamPlugin.stop(LocalDreamPlugin.java:5). What waited for it may not have finished – try it again.",
    ]);
    expect(seen).toBe(9000);
    // a trace whose crash Android did not record (yet): said by itself
    expect(exitNotes({ java: [{ at: 50, thread: 'model-remove', caught: false, trace: 'java.lang.Error: x' }] }, 0, fmt).notes).toEqual(['Chronicle crashed at T50: java.lang.Error: x (thread model-remove)']);
    // another process of the app is named
    expect(exitNotes({ exits: [{ at: 7, reason: 4, process: 'dev.chronicle.app:engine' }] }, 0, fmt).notes[0]).toBe('Chronicle stopped at T7 (its dev.chronicle.app:engine process): it crashed.');
  });

  it('decision 433: what the on-device model was doing when the app ended, matched by the process', () => {
    const llama = [
      { pid: 41, model: 'Huihui-gemma-4-E2B.Q4_K_M.gguf', where: 'gpu (QUALCOMM Adreno(TM) 830)', phase: 'reading', since: 1000, said: 'ggml_backend_opencl: error -5', aborted: false },
      { pid: 42, model: 'K2.gguf', where: 'npu', phase: 'loading', since: 5000, said: 'GGML_ASSERT(x) failed', aborted: true },
      { pid: 43, model: 'K2.gguf', where: 'cpu', phase: 'in memory', since: 1, said: '', aborted: false },
    ];
    const out = exitNotes(
      {
        exits: [
          { at: 181000, pid: 41, reason: 5, importance: 100, rssKb: 5452595, desc: 'crash' },
          { at: 6000, pid: 42, reason: 2, status: 6 },
          { at: 9000, pid: 43, reason: 3, importance: 400 },
          { at: 9500, pid: 44, reason: 3 },
        ],
        llama,
      },
      0,
      fmt,
    );
    expect(out.notes).toEqual([
      'Chronicle stopped at T6000: it was killed (signal 6). The on-device model K2.gguf was loading onto the NPU (for 1 s). llama.cpp said: GGML_ASSERT(x) failed',
      'Chronicle stopped at T9000: Android closed it to free memory. It was in the background. The on-device model K2.gguf was in memory on the CPU, not working.',
      'Chronicle stopped at T9500: Android closed it to free memory.',
      'Chronicle stopped at T181000: it crashed in native code. It was in front and held 5.2 GB. Android: crash. The on-device model Huihui-gemma-4-E2B.Q4_K_M.gguf was reading the chat on the GPU (for 3 min). llama.cpp said: ggml_backend_opencl: error -5',
    ]);
    // said at once when it was working, not when it only sat in memory
    expect(out.told).toEqual([
      'Chronicle closed while Huihui-gemma-4-E2B.Q4_K_M.gguf was reading the chat on the GPU (for 3 min): it crashed in native code (the app held 5.2 GB). More in the error log.',
      'Chronicle closed while K2.gguf was loading onto the NPU (for 1 s): it was killed (signal 6). More in the error log.',
    ]);
    // its last error is not blamed for a kill it did not cause
    expect(exitNotes({ exits: [{ at: 9, pid: 41, reason: 3 }], llama }, 0, fmt).notes[0]).toBe('Chronicle stopped at T9: Android closed it to free memory. The on-device model Huihui-gemma-4-E2B.Q4_K_M.gguf was reading the chat on the GPU.');
    expect(llamaDoing({ model: 'x', phase: 'odd' }, { at: 1 })).toBeNull();
  });
});

// decision 487: the image engine's record – what it was doing, and how short of memory the phone was
describe('what the image engine was doing when the app ended', async () => {
  const { dreamDoing } = await import('../../src/exits.js');
  const fmt = () => 'then';
  const rec = { pid: 42, model: 'Nova Anime Turbo', kind: 'animaturbo', w: 1024, h: 1024, loras: 2, phase: 'drawing', step: 5, total: 8, availMb: 3400, minAvailMb: 310, totalMb: 11468 };
  it('the model, size, step, LoRAs, and the memory free when it began and at the least', () => {
    expect(dreamDoing(rec)).toEqual({
      what: 'drawing with Nova Anime Turbo at 1024 × 1024 (step 5 of 8), with 2 LoRAs',
      text: ' The image engine was drawing with Nova Anime Turbo at 1024 × 1024 (step 5 of 8), with 2 LoRAs. The phone had 3.3 GB free of 11.2 GB when it began, and 310 MB at the least while it worked.',
    });
    expect(dreamDoing({ ...rec, phase: 'starting' }).what).toBe('loading the image model Nova Anime Turbo at 1024 × 1024');
    expect(dreamDoing({ ...rec, phase: 'loaded' }).text).toBe(' The image engine was keeping Nova Anime Turbo loaded between pictures.');
    expect(dreamDoing({ ...rec, phase: 'ended' })).toBeNull();
    expect(dreamDoing(null)).toBeNull();
  });
  it("goes with Android's record of that process, and is told at once when a picture was being made", () => {
    const r = { exits: [{ at: 100, reason: 3, importance: 100, pid: 42, rssKb: 900 * 1024 }], dream: [rec, { ...rec, pid: 7 }] };
    const out = exitNotes(r, 0, fmt);
    expect(out.notes).toEqual(['Chronicle stopped at then: Android closed it to free memory. It was in front and held 900 MB. The image engine was drawing with Nova Anime Turbo at 1024 × 1024 (step 5 of 8), with 2 LoRAs. The phone had 3.3 GB free of 11.2 GB when it began, and 310 MB at the least while it worked.']);
    expect(out.told).toEqual(['Chronicle closed while the image engine was drawing with Nova Anime Turbo at 1024 × 1024 (step 5 of 8), with 2 LoRAs: Android closed it to free memory. The phone had 3.3 GB free of 11.2 GB when it began, and 310 MB at the least while it worked. More in the error log.']);
    // another process's record is not this one's
    expect(exitNotes({ exits: [{ at: 100, reason: 3, pid: 9 }], dream: [rec] }, 0, fmt).notes[0]).not.toContain('image engine');
  });
  it("the screen's WebView ended while a picture was being made says so", () => {
    const out = exitNotes({ screen: `200 memory dream ${JSON.stringify(rec)}\n150 crashed` }, 0, fmt);
    expect(out.notes).toEqual([
      "Chronicle's screen (its WebView) crashed at then, and was started again.",
      "Chronicle's screen (its WebView) was ended by Android to free memory at then, and was started again. The image engine was drawing with Nova Anime Turbo at 1024 × 1024 (step 5 of 8), with 2 LoRAs. The phone had 3.3 GB free of 11.2 GB when it began, and 310 MB at the least while it worked.",
    ]);
  });
});

// decision 562: speech on the GPU in a process of its own, and where a native crash was
describe("the speech helper's process and native crashes", () => {
  const fmt = (t) => `T${t}`;
  const native = 'SIGABRT; abort: GGML_ASSERT(0) failed, thread hear\n  #0 libc.so +0x1 abort\n  #1 libggml-base.so +0x2 ggml_abort\n  #2 libchronicle_gpu_opencl.so +0x3 ggml_cl_im2col\nits last lines:\n  llama.cpp: error -54';

  it('says the app stayed open, what it was doing and where it was, and shows no "Chronicle closed"', () => {
    const r = { exits: [{ at: 9, reason: 5, pid: 7, process: 'dev.chronicle.app:hear', native }], llama: [{ pid: 7, model: 'asr-qwen3', where: 'gpu', phase: 'hearing', since: 0, said: 'error -54', aborted: true }] };
    const { notes, told } = exitNotes(r, 0, fmt);
    expect(notes[0]).toContain("Chronicle's speech helper on the GPU stopped (the app stayed open) at T9");
    expect(notes[0]).toContain('asr-qwen3 was turning speech into text on the GPU');
    expect(notes[0]).toContain('Where: SIGABRT; abort: GGML_ASSERT(0) failed, thread hear – libggml-base.so +0x2 ggml_abort ← libchronicle_gpu_opencl.so +0x3 ggml_cl_im2col.');
    expect(told).toEqual([]);
  });

  it('Android closing the idle helper is not reported', () => {
    for (const e of [{ reason: 3 }, { reason: 2, status: 9 }, { reason: 13 }, { reason: 14 }]) expect(exitNotes({ exits: [{ at: 9, process: 'dev.chronicle.app:hear', ...e }] }, 0, fmt).notes).toEqual([]);
  });

  it('speech in the app itself is said too, and no record adds nothing', () => {
    const r = { exits: [{ at: 9, reason: 5, pid: 7 }], llama: [{ pid: 7, model: 'asr-qwen3', where: 'npu', phase: 'hearing', since: 0 }] };
    const { notes, told } = exitNotes(r, 0, fmt);
    expect(notes[0]).toContain('turning speech into text on the NPU');
    expect(notes[0]).not.toContain('Where:');
    expect(told).toHaveLength(1);
    expect(nativeWhere('')).toBe('');
  });
});
