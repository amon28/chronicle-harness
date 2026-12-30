import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { beforeEach, expect, test, vi } from 'vitest';
import { resetSpeeds, setSpeed, SPEED_GROUPS, speedOn, speedSwitch, speedSwitches } from '../../src/speedswitch.js';

beforeEach(() => {
  const m = new Map();
  globalThis.localStorage = { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k) };
});

test('a speed switch: as built in until it is set, then as set', () => {
  const seen = [];
  const a = speedSwitch({ id: 'a', name: 'A', change: (on) => seen.push(on) });
  const b = speedSwitch({ id: 'b', name: 'B', on: false });
  expect([a(), b()]).toEqual([true, false]);
  setSpeed('a', false);
  setSpeed('b', true);
  expect([a(), b(), seen]).toEqual([false, true, [false]]);
  expect(speedSwitches().map((s) => [s.id, s.at, s.on])).toEqual([['a', true, false], ['b', false, true]]);
  expect(speedOn('unknown')).toBe(false);
});

test('without storage the new way is on, as built in', () => {
  delete globalThis.localStorage;
  const a = speedSwitch({ id: 'c', name: 'C' });
  setSpeed('c', false);
  expect(a()).toBe(true);
});

test('back to defaults: only those that are not as built in, each told; one set by hand to what it is anyway stays (748)', () => {
  const seen = [];
  const change = (id) => (on) => seen.push([id, on]);
  for (const [id, on] of [['r1', true], ['r2', false], ['r3', true], ['r4', true]]) speedSwitch({ id, name: id, on, change: change(id) });
  setSpeed('r1', false);
  setSpeed('r2', true);
  setSpeed('r3', true);
  localStorage.setItem('speed:not-on-this-phone', '0');
  seen.length = 0;
  expect(resetSpeeds()).toBe(2);
  expect(seen).toEqual([['r1', true], ['r2', false]]);
  expect(['r1', 'r2', 'r3', 'not-on-this-phone'].map((id) => localStorage.getItem('speed:' + id))).toEqual([null, null, '1', '0']);
  expect(resetSpeeds()).toBe(0);
});

test('what a retired switch left in the storage is not shown, not counted and no fault (752)', () => {
  localStorage.setItem('speed:fast-diff', '0');
  localStorage.setItem('speed:two-threads', '1');
  speedSwitch({ id: 's1', name: 'S1' });
  expect(speedSwitches().filter((s) => s.on !== s.at)).toEqual([]);
  expect(speedSwitches().map((s) => s.id)).not.toContain('fast-diff');
  expect(resetSpeeds()).toBe(0);
  expect(() => setSpeed('fast-diff', true)).not.toThrow();
  expect(localStorage.getItem('speed:fast-diff')).toBe('0'); // it stays: the only note of what was set by hand
});

test('a switch whose change fails holds up neither the others nor the page (748)', () => {
  const said = vi.spyOn(console, 'error').mockImplementation(() => {});
  const seen = [];
  speedSwitch({ id: 'f1', name: 'F1', change: () => { throw new Error('no'); } });
  speedSwitch({ id: 'f2', name: 'F2', change: (on) => seen.push(on) });
  expect(() => setSpeed('f1', false)).not.toThrow();
  setSpeed('f2', false);
  expect(resetSpeeds()).toBe(2);
  expect([speedOn('f1'), speedOn('f2'), seen]).toEqual([true, true, [false, true]]);
  expect(said).toHaveBeenCalledTimes(2);
  said.mockRestore();
});

test('every speed switch of the app stands under one of the subjects in Settings (748)', () => {
  const files = execFileSync('git', ['grep', '-l', 'speedSwitch({', '--', 'src'], { encoding: 'utf8' }).trim().split('\n').filter((f) => f !== 'src/speedswitch.js');
  const ids = [];
  for (const f of files)
    for (const [, inside] of readFileSync(f, 'utf8').matchAll(/speedSwitch\(\{([\s\S]*?)\bname:/g)) {
      const id = /\bid: ([^,]+),/.exec(inside)?.[1];
      ids.push(id);
      expect(Object.keys(SPEED_GROUPS), `${f}: ${id} needs a group`).toContain(/\bgroup: '(\w+)'/.exec(inside)?.[1]);
    }
  expect(ids.length).toBeGreaterThan(20);
  expect(new Set(ids).size).toBe(ids.length);
  // retired with decision 752: an id is not used again, or an entry left from then would set the new switch (one that is taken back comes off this list)
  const gone = 'fast-diff diff-far-edits fast-base64 save-head stream-cut keep-code quiet-stream lazy-steps cachecheck-pictures cache-files-line procs-one-look grep-limit agent-gather agent-steps reading-place story-in-parts load-tools-limit short-follow join-pieces two-threads'.split(' ');
  expect(ids.filter((id) => gone.some((g) => id.includes(`'${g}'`)))).toEqual([]);
});
