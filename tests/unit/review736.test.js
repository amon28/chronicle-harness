// Review of decision 736: what must hold for the model list.
import { expect, it } from 'vitest';
import { keptModels, mergeModelCache, modelStep, quietIn, runsModel } from '../../src/ccmodels.js';

const list = (values, current = 'default') => [{ id: 'model', category: 'model', type: 'select', currentValue: current, options: values.map(([value, name]) => ({ value, name })) }];
const rows = [['default', 'Default'], ['opus', 'Opus 5.6'], ['haiku', 'Haiku 5.5']];

it('a normal list: the same steps and the same cache as before', () => {
  for (const m of ['', 'default', 'opus', 'haiku']) expect(modelStep(list(rows), m, { byName: true })).toEqual(modelStep(list(rows), m));
  // (each has the time it was made)
  expect({ ...mergeModelCache(null, list(rows), { keep: true }), at: 0 }).toEqual({ ...mergeModelCache(null, list(rows)), at: 0 });
});
it('no list, or no such setting: nothing is made up', () => {
  expect(modelStep(undefined, 'mythos', { byName: true })).toBeNull();
  expect(modelStep([], 'mythos', { byName: true })).toBeNull();
  expect(keptModels(null)).toEqual([]);
  expect(quietIn({ DISABLE_TELEMETRY: '' })).toBe('');
});
it('a name the adapter reads as another, listed model is not taken for the one asked', () => {
  // (claude-agent-acp 0.120.1 may set "opus" for "claude-opus-5-5")
  expect(runsModel(list(rows, 'opus'), 'claude-opus-5-5')).toBe(false);
  expect(runsModel(list(rows, 'opus'), 'claude-opus-5-6')).toBe(true);
});
