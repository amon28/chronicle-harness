import { expect, it } from 'vitest';
import { isNewer } from '../../src/mods.js';
it('knows which version of a mod is newer', () => {
  for (const [a, b] of [['1.10.0', '1.9.9'], ['2', '1.9'], ['v1.0.1', '1.0'], ['2.0.0', '2.0.0-beta']]) {
    expect(isNewer(a, b)).toBe(true);
    expect(isNewer(b, a)).toBe(false);
  }
  expect(isNewer('1.0', '1.0.0')).toBe(false);
  expect(isNewer('', undefined)).toBe(false);
});
