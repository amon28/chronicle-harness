// The off switch of closed-sheets.css: a class on <html>, set as the entry loads and changed at once from Settings.
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { readFileSync } from 'node:fs';

const classes = new Set();
const kept = new Map();
beforeEach(() => {
  classes.clear();
  kept.clear();
  vi.resetModules();
  vi.stubGlobal('document', { documentElement: { classList: { toggle: (c, on) => (on ? classes.add(c) : classes.delete(c)) } } });
  vi.stubGlobal('localStorage', { getItem: (k) => kept.get(k) ?? null, setItem: (k, v) => kept.set(k, v) });
});
afterEach(() => vi.unstubAllGlobals());

test('on at first: nothing on <html>, so the first layout needs no script', async () => {
  await import('../../src/closed-sheets.js');
  expect([...classes]).toEqual([]);
});

test('turned off: the old way from the start, and both ways at once from Settings', async () => {
  kept.set('speed:closed-sheets', '0');
  await import('../../src/closed-sheets.js');
  expect([...classes]).toEqual(['sheets-laid-out']);
  const { setSpeed, speedSwitches } = await import('../../src/speedswitch.js');
  expect(speedSwitches().map((s) => s.id)).toContain('closed-sheets');
  setSpeed('closed-sheets', true);
  expect([...classes]).toEqual([]);
  setSpeed('closed-sheets', false);
  expect([...classes]).toEqual(['sheets-laid-out']);
});

test('the rule and its switch are loaded by the entry, before the settings are read', () => {
  const boot = readFileSync(new URL('../../src/boot.js', import.meta.url), 'utf8');
  const at = (s) => boot.indexOf(s);
  expect(at("import './style.css'")).toBeGreaterThan(-1);
  expect(at("import './closed-sheets.css'")).toBeGreaterThan(at("import './style.css'"));
  expect(at("import './closed-sheets.js'")).toBeGreaterThan(-1);
  expect(at("import './closed-sheets.js'")).toBeLessThan(at("from './store.js'"));
});
