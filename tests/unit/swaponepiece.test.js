import { readFileSync } from 'node:fs';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';

let told;
beforeEach(() => {
  const m = new Map();
  told = [];
  globalThis.localStorage = { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => m.set(k, String(v)) };
  globalThis.__ocmLocalDream = { swapOnePiece: async (o) => void told.push(o.on) };
  vi.resetModules();
});
afterEach(() => {
  delete globalThis.localStorage;
  delete globalThis.__ocmLocalDream;
});

test('one piece for a new prompt: off until it is switched on, and the engine is told at each start and change', async () => {
  const { swapOnePiece } = await import('../../src/swaponepiece.js');
  const { setSpeed, speedSwitches } = await import('../../src/speedswitch.js');
  expect(swapOnePiece()).toBe(false);
  expect(speedSwitches().find((s) => s.id === 'swap-one-piece')).toMatchObject({ at: false, on: false });
  expect(told).toEqual([false]);
  setSpeed('swap-one-piece', true);
  expect(told).toEqual([false, true]);
  // the next start of the app: Java has forgotten it
  vi.resetModules();
  expect((await import('../../src/swaponepiece.js')).swapOnePiece()).toBe(true);
  expect(told).toEqual([false, true, true]);
  (await import('../../src/speedswitch.js')).setSpeed('swap-one-piece', false);
  expect(told).toEqual([false, true, true, false]);
});

test('an app part that does not know it, or refuses, is left alone', async () => {
  globalThis.__ocmLocalDream = {};
  await import('../../src/swaponepiece.js');
  vi.resetModules();
  globalThis.__ocmLocalDream = { swapOnePiece: () => Promise.reject(new Error('not implemented')) };
  await import('../../src/swaponepiece.js');
  await new Promise((r) => setTimeout(r));
});

test('the switch has the same name on its way to the engine', () => {
  const at = '../../android/app/src/main/';
  const read = (f) => readFileSync(new URL(at + f, import.meta.url), 'utf8');
  const dream = read('java/dev/chronicle/app/LocalDreamPlugin.java');
  expect(dream).toMatch(/@PluginMethod\s+public void swapOnePiece\(PluginCall call\)/);
  expect(dream).toContain('AnimaTurbo.withSwap(req, swapOnePiece)');
  expect(read('java/dev/chronicle/app/AnimaTurbo.java')).toContain('req.put("swapOne", true)');
  expect(read('cpp/anima/engine_main.cpp')).toContain('r.swapOne = job.value("swapOne", false)');
});
