import { afterEach, beforeEach, expect, test, vi } from 'vitest';

let told;
beforeEach(() => {
  const m = new Map();
  told = [];
  globalThis.localStorage = { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => m.set(k, String(v)) };
  globalThis.__ocmLlama = { lazyTable: async (o) => void told.push(o.on) };
  vi.resetModules();
});
afterEach(() => {
  delete globalThis.localStorage;
  delete globalThis.__ocmLlama;
});

test("Gemma's table in the file: on until it is switched off, and the engine is told at each start and change", async () => {
  const { gemmaTableInFile } = await import('../../src/gemmatable.js');
  const { setSpeed, speedSwitches } = await import('../../src/speedswitch.js');
  expect(gemmaTableInFile()).toBe(true);
  expect(speedSwitches().find((s) => s.id === 'gemma-table')).toMatchObject({ at: true, on: true });
  expect(told).toEqual([true]);
  setSpeed('gemma-table', false);
  expect(told).toEqual([true, false]);
  // the next start of the app: Java has forgotten it
  vi.resetModules();
  expect((await import('../../src/gemmatable.js')).gemmaTableInFile()).toBe(false);
  expect(told).toEqual([true, false, false]);
  setSpeed('gemma-table', true);
});

test('an engine that does not know it, or refuses, is left alone', async () => {
  globalThis.__ocmLlama = {};
  await import('../../src/gemmatable.js');
  vi.resetModules();
  globalThis.__ocmLlama = { lazyTable: () => Promise.reject(new Error('not implemented')) };
  await import('../../src/gemmatable.js');
  await new Promise((r) => setTimeout(r));
});
