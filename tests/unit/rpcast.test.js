import { describe, expect, it } from 'vitest';
import { cleanLook, picRequest } from '../../src/rppics.js';
import { creatorDefs, creatorPrompt } from '../../src/creatortools.js';

// decision 522: a card's cast – the other characters in it, each with their own look for pictures
const card = cleanLook({
  words: 'two girls, school uniforms',
  style: 'anime screencap',
  model: 'anima-turbo',
  loras: [{ file: 'style.safetensors', strength: 0.6 }],
  seed: 7,
  cast: [
    { name: 'Mari', words: 'Mari, short black hair, red eyes', loras: [{ file: 'mari.safetensors', strength: 1 }], seed: 11 },
    { name: 'Midori Aoyama', words: 'Midori, long green hair, glasses', loras: [{ file: 'midori.safetensors', strength: 0.8 }], negative: 'short hair' },
    { name: 'Ren', words: 'Ren, a tall boy, grey hoodie' },
  ],
});
const people = [{ name: 'Mari & Midori', look: card }, { name: 'Alex', look: cleanLook({ words: 'Alex, a young man, brown hair' }) }];

describe('a card with a cast', () => {
  it('a picture of one of them: their words, LoRA and seed – not the card’s appearance', () => {
    const r = picRequest({ prompt: 'Midori reading by the window' }, people);
    expect(r.prompt).toContain('Midori, long green hair, glasses');
    expect(r.prompt).not.toContain('two girls');
    expect(r.prompt).toContain('anime screencap'); // the art style stays
    expect(r.loras).toEqual([{ name: 'midori.safetensors', weight: 0.8 }]);
    expect(r.seed).toBe(7); // no seed of her own: the card's
    expect(r.model).toBe('anima-turbo');
    expect(r.negative).toContain('short hair');
    expect(r.who).toEqual(['Midori Aoyama']); // by her first name
  });
  it('two of them: both looks, both LoRAs; the first named leads', () => {
    const r = picRequest({ prompt: 'Mari and Midori at the beach' }, people);
    expect(r.prompt).toContain('Mari, short black hair');
    expect(r.prompt).toContain('Midori, long green hair');
    expect(r.prompt).not.toContain('two girls');
    expect(r.loras.map((x) => x.name)).toEqual(['mari.safetensors', 'midori.safetensors']);
    expect(r.seed).toBe(11);
  });
  it('one without LoRAs of their own gets the card’s', () => {
    const r = picRequest({ prompt: 'Ren waves' }, people);
    expect(r.loras).toEqual([{ name: 'style.safetensors', weight: 0.6 }]);
    expect(r.prompt).toContain('Ren, a tall boy');
  });
  it('no one of the cast named: the card as before; you as before', () => {
    expect(picRequest({ prompt: 'Mari & Midori together' }, [{ name: 'Mari & Midori', look: cleanLook({ words: 'two girls' }) }]).prompt).toContain('two girls');
    const r = picRequest({ prompt: 'Alex in the rain' }, people);
    expect(r.prompt).toContain('Alex, a young man');
    expect(r.prompt).not.toContain('Mari,');
  });
  it('the cast is kept clean: names, no doubles, at most 100', () => {
    const l = cleanLook({ cast: [{ name: 'A' }, { name: 'Bo', seed: '5', loras: [{ file: '../x' }] }, { name: 'bo' }, ...Array.from({ length: 120 }, (_, i) => ({ name: `N${i}x` }))] });
    expect(l.cast[0]).toEqual({ name: 'Bo', seed: 5 });
    expect(l.cast).toHaveLength(100); // decisions 525–526: was 8, then 24
  });
});

// decision 524: an agent asked for a cast said there was no such thing – the guidance and the tool say so now
describe('the assistant knows about the cast', () => {
  it('in its guidance and in the look it can set', () => {
    expect(creatorPrompt()).toContain('each of the others gets a row in look.cast');
    const edit = creatorDefs().find((d) => d.function.name === 'edit_persona').function;
    expect(edit.parameters.properties.look.description).toContain('cast: a card with MORE THAN ONE character');
    expect(edit.parameters.properties.look.properties.cast.items.required).toEqual(['name', 'appearance']);
  });
});

describe('a cast member keeps their pictures (decision 527)', () => {
  it('only picture-store keys, each once, at most 12', () => {
    const keys = Array.from({ length: 15 }, (_, i) => `cp_abcdef${String(i).padStart(2, '0')}`);
    const [r] = cleanLook({ cast: [{ name: 'Ren', pics: ['../art', 'cp_x', keys[0], keys[0], ...keys] }] }).cast;
    expect(r.pics[0]).toBe(keys[0]);
    expect(r.pics).toHaveLength(12);
    expect(r.pics.every((k) => /^cp_/.test(k))).toBe(true);
  });
});
