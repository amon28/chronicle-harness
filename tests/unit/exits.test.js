import { describe, expect, it } from 'vitest';
import { exitNotes, llamaDoing, traceLine } from '../../src/exits.js';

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
