// One native listener per event name for all requests (src/onelistener.js). The stand-in does what Capacitor's
// Plugin.java does: an event is sent once to EACH listener, as a copy of its own.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { oneListener } from '../../src/onelistener.js';
import { setSpeed, speedSwitches } from '../../src/speedswitch.js';

const store = new Map();
vi.stubGlobal('localStorage', { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, v) });

function native() {
  const p = {
    listeners: [],
    crossed: 0,
    started: [],
    addListener: vi.fn(async (name, fn) => {
      const l = { name, fn };
      p.listeners.push(l);
      return { remove: async () => void (p.listeners = p.listeners.filter((x) => x !== l)) };
    }),
    start: vi.fn(async (o) => void p.started.push(o)),
    cancel: vi.fn(async () => {}),
    send(name, data) {
      for (const l of [...p.listeners])
        if (l.name === name) {
          p.crossed++;
          l.fn(structuredClone(data));
        }
    },
  };
  return p;
}
/** A request as api.js makes it: three listeners that look at the id themselves. */
async function request(g, id) {
  const got = [];
  const subs = await Promise.all(['chunk', 'done', 'error'].map((n) => g.addListener(n, (e) => e.id === id && got.push(n === 'chunk' ? e.data : n))));
  await g.start({ id });
  return { got, end: () => subs.forEach((s) => s.remove()) };
}

let p;
let g;
beforeEach(() => {
  store.clear();
  p = native();
  g = oneListener(p);
});
afterEach(() => vi.restoreAllMocks());

describe('one listener', () => {
  it('four requests: each piece crosses once, and each gets its own in order', async () => {
    const four = await Promise.all(['a', 'b', 'c', 'd'].map((id) => request(g, id)));
    for (let i = 0; i < 3; i++) for (const id of ['a', 'b', 'c', 'd']) p.send('chunk', { id, data: id + i });
    expect(p.crossed).toBe(12);
    expect(four.map((r) => r.got.join())).toEqual(['a0,a1,a2', 'b0,b1,b2', 'c0,c1,c2', 'd0,d1,d2']);
    four.forEach((r) => r.end());
    // the listener stays for the next request
    const again = await request(g, 'e');
    p.send('done', { id: 'e' });
    expect(again.got).toEqual(['done']);
    expect(p.addListener).toHaveBeenCalledTimes(3);
  });

  it('switched off: a listener of its own for each request, as before', async () => {
    setSpeed('one-listener', false);
    const four = await Promise.all(['a', 'b', 'c', 'd'].map((id) => request(g, id)));
    for (const id of ['a', 'b', 'c', 'd']) p.send('chunk', { id, data: id });
    expect(p.crossed).toBe(16);
    expect(four.map((r) => r.got.join())).toEqual(['a', 'b', 'c', 'd']);
    expect(p.started[0]).toEqual({ id: 'a' });
    four.forEach((r) => r.end());
    expect(p.listeners).toEqual([]);
  });

  it('switched off while a reply comes: it is not lost, and then the lasting listener goes', async () => {
    const a = await request(g, 'a');
    setSpeed('one-listener', false);
    const b = await request(g, 'b');
    p.send('chunk', { id: 'a', data: 1 });
    p.send('chunk', { id: 'b', data: 2 });
    expect([a.got, b.got]).toEqual([[1], [2]]);
    a.end();
    b.end();
    await new Promise((r) => setTimeout(r));
    expect(p.listeners).toEqual([]);
    // …at once when nothing runs, and on again it works again
    setSpeed('one-listener', true);
    (await request(g, 'c')).end();
    expect(p.listeners).toHaveLength(3);
    setSpeed('one-listener', false);
    await new Promise((r) => setTimeout(r));
    expect(p.listeners).toEqual([]);
    setSpeed('one-listener', true);
    const d = await request(g, 'd');
    p.send('chunk', { id: 'd', data: 4 });
    expect(d.got).toEqual([4]);
  });

  it('leaves the other methods alone', async () => {
    await g.start({ id: 'a', url: 'u' });
    expect(p.started).toEqual([{ id: 'a', url: 'u' }]);
    await g.cancel({ id: 'a' });
    expect(p.cancel).toHaveBeenCalledWith({ id: 'a' });
    expect(speedSwitches().map((s) => s.id)).toEqual(['one-listener']);
  });

  it('nothing after remove(), also when it is called in the middle of an event', async () => {
    const got = [];
    let second;
    await g.addListener('chunk', () => (got.push(1), second.remove()));
    second = await g.addListener('chunk', () => got.push(2));
    p.send('chunk', {});
    p.send('chunk', {});
    expect(got).toEqual([1, 1]);
  });

  it('nothing is lost before Android has answered: a request waits for it, an event that comes sooner is handed on', async () => {
    let ready;
    p.addListener = (name, fn) => (p.listeners.push({ name, fn }), new Promise((r) => (ready = () => r({ remove() {} }))));
    const got = [];
    let there = false;
    const sub = g.addListener('chunk', (e) => got.push(e)).then(() => (there = true));
    await new Promise((r) => setTimeout(r));
    expect(there).toBe(false);
    p.send('chunk', 'early');
    ready();
    await sub;
    expect(got).toEqual(['early']);
  });

  it("one request's fault is not the others'", async () => {
    const err = vi.spyOn(console, 'error').mockImplementation(() => {});
    const got = [];
    await g.addListener('chunk', () => {
      throw new Error('bad piece');
    });
    await g.addListener('chunk', (e) => got.push(e));
    p.send('chunk', 'x');
    expect(got).toEqual(['x']);
    expect(err).toHaveBeenCalled();
  });

  it('refused by Android: the caller is told, and the next one asks again', async () => {
    p.addListener.mockRejectedValueOnce(new Error('no'));
    await expect(g.addListener('chunk', () => {})).rejects.toThrow('no');
    const got = [];
    await g.addListener('chunk', (e) => got.push(e));
    p.send('chunk', 'x');
    expect(got).toEqual(['x']);
  });
});
