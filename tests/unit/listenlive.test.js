// decision 596: what is left of one turn's listening must not end the next one's (they share the phone's recogniser)
import { expect, it, vi } from 'vitest';

it('the late Stop of a finished turn does not close the next turn', async () => {
  vi.useFakeTimers();
  const ls = {};
  const emit = (n, e) => [...(ls[n] || [])].forEach((f) => f(e));
  let stops = 0;
  globalThis.__ocmSpeech = {
    addListener: (n, f) => ((ls[n] ||= []).push(f), Promise.resolve({ remove: () => (ls[n] = ls[n].filter((x) => x !== f)) })),
    startLive: async () => {},
    finishLive: async () => emit('liveResult', { text: 'one' }),
    stopLive: async () => void stops++,
  };
  const { listenLive } = await import('../../src/speech.js');
  const a = listenLive({ pause: 300 });
  emit('livePartial', { text: 'one' });
  await vi.advanceTimersByTimeAsync(1000);
  expect(await a.promise).toBe('one');
  let heard = '';
  const b = listenLive({ pause: 5000, onPartial: (t) => (heard = t) });
  await vi.advanceTimersByTimeAsync(2000);
  a.stop(); // and a Stop on the old one does nothing either
  expect(stops).toBe(0);
  emit('livePartial', { text: 'two' });
  expect(heard).toBe('two');
  emit('liveResult', { text: 'two' });
  expect(await b.promise).toBe('two');
  vi.useRealTimers();
});
