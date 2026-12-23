// Decision 606: the link that starts the app is handled once, and not before the app is ready.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { listenForLinks } from '../../src/applinks.js';

/** Capacitor's App plugin after a cold start through a link: the event is kept for the first listener, and
 * getLaunchUrl still answers with the same link. */
const startedBy = (url) => {
  const kept = [{ url }];
  const app = {
    fns: [],
    addListener: async (ev, fn) => {
      app.fns.push(fn);
      for (const e of kept.splice(0)) fn(e);
      return { remove() {} };
    },
    getLaunchUrl: async () => ({ url }),
    open: (u) => app.fns.forEach((f) => f({ url: u })),
  };
  return app;
};

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

describe('links that open the app', () => {
  const run = 'chronicle://run?token=t&prompt=hello';
  it('the link that started the app runs once, after the boot', async () => {
    let ready = false;
    const got = [];
    listenForLinks(startedBy(run), (u) => got.push(u), () => ready);
    await vi.advanceTimersByTimeAsync(2000);
    expect(got).toEqual([]); // still booting
    ready = true;
    await vi.advanceTimersByTimeAsync(2000);
    expect(got).toEqual([run]);
  });
  it('a link that comes while the app is open runs at once, also the same one again', () => {
    const app = startedBy(run);
    const got = [];
    listenForLinks(app, (u) => got.push(u), () => true);
    app.open(run);
    expect(got).toEqual([run, run]);
  });
  it('a boot that never says it is ready does not lose the link', async () => {
    const got = [];
    listenForLinks(startedBy(run), (u) => got.push(u), () => false);
    await vi.advanceTimersByTimeAsync(40000);
    expect(got).toEqual([run]);
  });
});
