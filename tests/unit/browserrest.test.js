import { beforeEach, expect, it, vi } from 'vitest';

// The switch that lets hidden browser pages rest: off at first, Android told only when it is on or changes.
const kept = new Map();
const rest = vi.fn(async () => {});
beforeEach(() => {
  kept.clear();
  rest.mockClear();
  vi.resetModules();
  vi.stubGlobal('localStorage', { getItem: (k) => kept.get(k) ?? null, setItem: (k, v) => kept.set(k, v) });
  vi.stubGlobal('__ocmBrowser', { open: async () => ({}), rest });
});
const load = async () => ({ ...(await import('../../src/browserrest.js')), ...(await import('../../src/speedswitch.js')) });

it('is off at first, and Android is not even called', async () => {
  const { browserRests, speedSwitches } = await load();
  expect(browserRests()).toBe(false);
  expect(speedSwitches().find((s) => s.id === 'browser-rest')).toMatchObject({ at: false, on: false });
  expect(rest).not.toHaveBeenCalled();
});

it('switched on or off, Android is told at once', async () => {
  const { setSpeed, browserRests } = await load();
  setSpeed('browser-rest', true);
  expect(browserRests()).toBe(true);
  setSpeed('browser-rest', false);
  expect(rest.mock.calls).toEqual([[{ on: true }], [{ on: false }]]);
});

it('left on: told again at the next start', async () => {
  kept.set('speed:browser-rest', '1');
  await load();
  expect(rest.mock.calls).toEqual([[{ on: true }]]);
});

it('an app that does not know it, or no browser at all, breaks nothing', async () => {
  kept.set('speed:browser-rest', '1');
  rest.mockRejectedValueOnce(new Error('not implemented'));
  await load();
  vi.resetModules();
  vi.stubGlobal('__ocmBrowser', undefined);
  await load();
});

it('wait_ms keeps the page awake: it is asked something about once a second; switched off, nothing is asked', async () => {
  const { setSpeed } = await load();
  const { waitAwake } = await import('../../src/browsercontrol.js');
  vi.useFakeTimers();
  try {
    const page = { eval: vi.fn(async () => { throw new Error('in the middle of a load'); }) };
    const wait = async (ms) => {
      page.eval.mockClear();
      const from = Date.now();
      const done = waitAwake(page, ms).then(() => Date.now() - from);
      await vi.advanceTimersByTimeAsync(20000);
      return [await done, page.eval.mock.calls.length];
    };
    expect(await wait(5000)).toEqual([5000, 0]);
    setSpeed('browser-rest', true);
    expect(await wait(5000)).toEqual([5000, 5]);
    expect(await wait(60000)).toEqual([15000, 16]); // never longer than 15 s
  } finally {
    vi.useRealTimers();
  }
});
