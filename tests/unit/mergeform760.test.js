import { expect, it } from 'vitest';
import { mergeForm } from '../../src/mergeform.js';

const was = { name: 'Ann', tools: true, card: { scenario: 'A storm.', first_mes: 'Hi.' }, look: { words: 'red hair' } };
it('nothing changed meanwhile: the form as it is, also what it tidies up', () => {
  const form = { ...was, name: 'Ann', description: 'tidy' };
  expect(mergeForm(was, form, form, structuredClone(was), ['card', 'look'])).toEqual(form);
});
it('changed meanwhile: that stays, field by field, unless the same field was changed in the form', () => {
  const now = { name: 'Anna', tools: false, card: { scenario: 'A calm sea.', first_mes: 'Hello.' }, look: { words: 'grey hair', seed: 1 }, model: 'm' };
  const form = { ...was, tools: undefined, card: { ...was.card, first_mes: 'Come in.' } };
  expect(mergeForm(was, was, form, now, ['card', 'look'])).toEqual({ name: 'Anna', tools: undefined, card: { scenario: 'A calm sea.', first_mes: 'Come in.' }, look: { words: 'grey hair', seed: 1 }, model: 'm' });
});
it('taken away meanwhile: it stays away; there now and not before: it stays', () => {
  const { look, ...rest } = was;
  expect(mergeForm(was, was, was, { ...rest }, ['card', 'look']).look).toBe(undefined);
  expect(mergeForm(rest, rest, rest, was, ['card', 'look']).look).toEqual(look);
});
it('lists with names (cast, outfits): a row of yours and a row of the assistant are both kept', () => {
  const cast = [{ name: 'Ren', words: 'tall' }, { name: 'Mo', words: 'old' }, { name: 'Ida', words: 'blonde' }];
  const w = { look: { cast, outfits: [{ name: 'Casual', words: 'jeans' }] } };
  const form = { look: { cast: [{ name: 'Ren', words: 'very tall' }, cast[1], { name: 'Kai', words: 'yours' }], outfits: [] } }; // Ren changed, Ida taken out, Kai added, no outfits
  const now = { look: { cast: [{ name: 'Ren', words: 'tall', seed: 5 }, { name: 'Ida', words: 'red' }, { name: 'Uma', words: 'the assistant’s' }], outfits: [{ name: 'Casual', words: 'jeans' }, { name: 'Swim', words: 'swimsuit' }] } }; // Mo taken out
  expect(mergeForm(w, w, form, now, ['card', 'look']).look).toEqual({ cast: [{ name: 'Ren', words: 'very tall', seed: 5 }, { name: 'Kai', words: 'yours' }, { name: 'Uma', words: 'the assistant’s' }], outfits: [{ name: 'Swim', words: 'swimsuit' }] });
});
it('emptied on purpose stays empty; a list without names is the form’s', () => {
  const w = { card: { note: 'x', scenario: 'a', tags: ['a'] }, lorebookId: 'l1' };
  expect(mergeForm(w, w, { card: { note: null, scenario: '', tags: ['a', 'b'] }, lorebookId: undefined }, { card: { note: 'y', scenario: 'a', tags: ['c'], extra: 1 }, lorebookId: 'l2' }, ['card'])).toEqual({ card: { note: null, scenario: '', tags: ['a', 'b'], extra: 1 }, lorebookId: undefined });
});
