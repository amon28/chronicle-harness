import { expect, it } from 'vitest';
import { discardEdits, withTyped } from '../../src/lore.js';

// Decision 760: the assistant changes a lorebook that is open in its editor.
const e = (id, content, more = {}) => ({ id, name: id, keys: [id], content, ...more });
it('what you typed stays field by field, what the assistant wrote is in, one you deleted stays away, one you added stays', () => {
  const was = [e('a', 'red'), e('b', 'old'), e('c', 'gone')];
  const open = [e('a', 'blue'), e('b', 'old'), e('n', 'mine')];
  const { entries } = withTyped(open, was, [e('a', 'green', { constant: true }), e('b', 'new'), e('c', 'gone'), e('x', 'added')], new Set(['a', 'c', 'n']));
  expect(entries).toEqual([e('a', 'blue', { constant: true }), e('b', 'new'), e('x', 'added'), e('n', 'mine')]);
});
it('a second change by the assistant is in too, and Discard takes back only what you typed', () => {
  const was = [e('a', 'red'), e('b', 'old')], touched = new Set();
  const one = withTyped(was, was, [e('a', 'green'), e('b', 'old')], touched);
  one.entries[0].keys = ['a', 'typed'];
  touched.add('a');
  const two = withTyped(one.entries, one.was, [e('a', 'yellow'), e('b', 'old')], touched);
  expect(two.entries[0]).toEqual({ ...e('a', 'yellow'), keys: ['a', 'typed'] });
  expect(discardEdits({ entries: two.entries }, { entries: two.was }, touched).entries).toEqual([e('a', 'yellow'), e('b', 'old')]);
});
