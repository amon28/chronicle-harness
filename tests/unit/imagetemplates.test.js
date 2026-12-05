import { describe, expect, it } from 'vitest';
import { cleanTemplate, MAX_TEMPLATES, templateLine, withTemplate } from '../../src/imagetemplates.js';

// decision 366: saved prompts in the Image Studio
describe('saved prompts', () => {
  const p = { prompt: '1girl, rain', negative: 'blurry', modelId: 'own-nova-1', model: 'NovaAnime', steps: 16, cfg: 2, sampler: 'er_sde', width: 768, height: 768, seed: 42 };
  it('keeps only checked fields', () => {
    const t = cleanTemplate({ name: '  Rainy   night ', at: 5, params: { ...p, evil: '<script>', steps: 'x' }, thumb: 'javascript:alert(1)' });
    expect(t).toMatchObject({ name: 'Rainy night', at: 5 });
    expect(t.params).toEqual({ prompt: '1girl, rain', negative: 'blurry', modelId: 'own-nova-1', model: 'NovaAnime', cfg: 2, sampler: 'er_sde', width: 768, height: 768, seed: 42 });
    expect(t.thumb).toBeUndefined();
    expect(t.id).toMatch(/^[0-9a-z]{4,20}$/);
    expect(cleanTemplate({ name: '   ', params: p })).toBeNull();
    expect(cleanTemplate(null)).toBeNull();
    expect(cleanTemplate({ name: 'x'.repeat(90), params: {} }).name).toHaveLength(60);
    expect(cleanTemplate({ name: 'a', params: {}, thumb: 'data:image/jpeg;base64,/9j/AAA=' }).thumb).toBe('data:image/jpeg;base64,/9j/AAA=');
  });
  it('newest first; the same name (any case) is replaced, keeping its id', () => {
    let list = withTemplate([], { name: 'One', at: 1, params: p });
    list = withTemplate(list, { name: 'Two', at: 2, params: p });
    expect(list.map((t) => t.name)).toEqual(['Two', 'One']);
    const id = list[1].id;
    list = withTemplate(list, { name: 'one', at: 3, params: { ...p, steps: 24 } });
    expect(list.map((t) => t.name)).toEqual(['one', 'Two']);
    expect(list[0]).toMatchObject({ id, params: { steps: 24 } });
    expect(withTemplate(list, { name: '', params: p })).toBe(list);
  });
  it(`keeps the newest ${MAX_TEMPLATES}`, () => {
    let list = [];
    for (let i = 0; i < MAX_TEMPLATES + 5; i++) list = withTemplate(list, { name: `n${i}`, at: i, params: p });
    expect(list).toHaveLength(MAX_TEMPLATES);
    expect(list[0].name).toBe(`n${MAX_TEMPLATES + 4}`);
    expect(list.at(-1).name).toBe('n5');
  });
  it('says its settings in one line', () => {
    expect(templateLine(p, (s) => (s === 'er_sde' ? 'ER-SDE' : s))).toBe('NovaAnime · 768 × 768 · 16 steps · CFG 2 · ER-SDE · seed 42');
    expect(templateLine({ prompt: 'x' })).toBe('a new seed each time');
  });
});
