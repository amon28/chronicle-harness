import { expect, test } from 'vitest';
import { textCache } from '../../src/textcache.js';

test('kept by number: the one used longest ago goes', () => {
  const c = textCache({ most: 3 });
  for (const k of ['a', 'b', 'c']) c.set(k, k + '!');
  expect(c.get('a')).toBe('a!');
  c.set('d', 'd!');
  expect([c.get('a'), c.get('b'), c.get('c'), c.get('d')]).toEqual(['a!', undefined, 'c!', 'd!']);
});
test('kept by size: long ones make room sooner, and the sum stays right', () => {
  const c = textCache({ most: 400, chars: 1000 });
  for (let i = 0; i < 100; i++) c.set('k' + (i % 30), 'x'.repeat(50 + (i % 7) * 40));
  expect(c.chars).toBeLessThanOrEqual(1000);
  let sum = 0;
  for (let i = 0; i < 30; i++) sum += c.get('k' + i)?.length + ('k' + i).length || 0;
  expect(sum).toBe(c.chars);
  c.set('big', 'y'.repeat(5000)); // alone too big: kept until the next one, so the message on the screen is drawn once
  expect([c.size, c.get('big').length]).toEqual([1, 5000]);
  c.set('small', 'z');
  expect([c.size, c.get('small')]).toEqual([1, 'z']);
});
