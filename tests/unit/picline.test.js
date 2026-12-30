import { describe, expect, it } from 'vitest';
import { pictureLine } from '../../src/picline.js';

const tick = () => new Promise((r) => setTimeout(r));
/** A line whose engine is busy while `on`; work that ends when told. */
function setup(on = false) {
  const s = { busy: on, log: [], done: {}, line: null };
  s.line = pictureLine(() => s.busy);
  s.ask = (name, o = {}) =>
    s.line
      .take((signal) => (s.log.push(name), new Promise((ok, no) => ((s.done[name] = ok), signal.addEventListener('abort', () => no(new Error('cancelled')))))), { ...o, onWait: () => s.log.push(`${name} waits`) })
      .then((r) => `${name} ${r}`, (e) => `${name}: ${e.message}`);
  return s;
}

describe('the pictures of the chats wait in line', () => {
  it('a free engine draws at once; the next ones wait and come in the order asked', async () => {
    const s = setup();
    const all = [s.ask('a'), s.ask('b'), s.ask('c')];
    await tick();
    expect(s.log).toEqual(['b waits', 'c waits', 'a']);
    s.done.a('ok');
    await tick();
    expect(s.log.slice(3)).toEqual(['b']);
    s.done.b('ok');
    await tick();
    s.done.c('ok');
    expect(await Promise.all(all)).toEqual(['a ok', 'b ok', 'c ok']);
    expect([s.line.left(), s.line.turn()]).toEqual([false, false]);
  });

  it('waits for someone else’s work, until told that the engine is free', async () => {
    const s = setup(true);
    const a = s.ask('a');
    s.line.next();
    await tick();
    expect(s.log).toEqual(['a waits']);
    expect([s.line.left(), s.line.turn()]).toEqual([true, false]);
    s.busy = false;
    s.line.next();
    await tick();
    s.done.a('ok');
    expect(await a).toBe('a ok');
  });

  it('one that fails lets the next one draw', async () => {
    const s = setup();
    const bad = s.line.take(() => Promise.reject(new Error('no model'))).catch((e) => e.message);
    const b = s.ask('b');
    expect(await bad).toBe('no model');
    await tick();
    s.done.b('ok');
    expect(await b).toBe('b ok');
  });

  it('a reply of the phone’s text model comes before the pictures that wait', async () => {
    const s = setup();
    const all = [s.ask('a'), s.ask('b'), s.ask('text', { first: true })];
    await tick();
    s.done.a('ok');
    await tick();
    expect(s.log.filter((x) => !/waits/.test(x))).toEqual(['a', 'text']);
    s.done.text('ok');
    await tick();
    s.done.b('ok');
    expect(await Promise.all(all)).toEqual(['a ok', 'b ok', 'text ok']);
  });

  it('its own Stop ends the wait and leaves the others', async () => {
    const s = setup();
    const c = new AbortController();
    const all = [s.ask('a'), s.ask('b', { signal: c.signal }), s.ask('c')];
    c.abort();
    expect(await all[1]).toBe('b: cancelled');
    s.done.a('ok');
    await tick();
    expect(s.log.filter((x) => !/waits/.test(x))).toEqual(['a', 'c']);
    s.done.c('ok');
    await Promise.all(all);
    // and one stopped before it asks never gets in line
    expect(await s.ask('d', { signal: c.signal })).toBe('d: cancelled');
    expect(s.line.left()).toBe(false);
  });

  it('stop() ends the one drawing and all that wait; nothing is left to keep the app going for, and a new one draws', async () => {
    const s = setup();
    const all = [s.ask('a'), s.ask('b'), s.ask('c')];
    await tick();
    s.line.stop();
    expect(s.line.left()).toBe(false); // the first still winds down
    expect(await Promise.all(all)).toEqual(['a: cancelled', 'b: cancelled', 'c: cancelled']);
    expect(s.log).toEqual(['b waits', 'c waits', 'a']);
    const d = s.ask('d');
    await tick();
    s.done.d('ok');
    expect(await d).toBe('d ok');
  });
});
