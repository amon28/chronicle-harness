// decision 338: each image model says which chip its NPU build was made for, against this phone's
import { describe, expect, it } from 'vitest';
import { IMAGE_MODELS, chipFit } from '../../src/ondevice.js';

const elite = { soc: 'SM8750', abi: 'arm64-v8a' };
const by = (id) => IMAGE_MODELS.find((m) => m.id === id);

describe('chipFit', () => {
  it('only the Anima Turbo builds are made for the 8 Elite itself', () => {
    const exact = IMAGE_MODELS.filter((m) => chipFit(m, elite)?.exact).map((m) => m.id);
    expect(exact).toEqual(['anima-turbo-11', 'anima-turbo-11-low', 'novaanime-v3-turbo-lora']);
    expect(chipFit(by('anima-turbo-11'), elite)).toMatchObject({ label: 'Made for your 8 Elite' });
  });
  it("local-dream's builds say their chip, and every image model says something on an 8 Elite", () => {
    expect(chipFit(by('sdxl-illustrious'), elite)).toMatchObject({ exact: false, label: '8 Gen 3 build' });
    expect(chipFit(by('anima-novaanime3-turbo'), elite)).toMatchObject({ exact: false, label: '8 Gen 3 build' });
    expect(chipFit(by('sd-absolutereality'), elite)).toMatchObject({ exact: false, label: '8 Gen 2+ build' });
    expect(chipFit(by('dit-zimage-turbo'), elite)).toMatchObject({ exact: false, label: 'Not chip-specific' });
    expect(IMAGE_MODELS.filter((m) => !chipFit(m, elite))).toEqual([]);
    // the zips' names agree with what is said
    for (const m of IMAGE_MODELS.filter((x) => chipFit(x, elite).label === '8 Gen 3 build')) expect(m.path).toMatch(/_8gen3\.zip$/);
  });
  it('nothing on a phone whose NPU the app does not run', () => {
    expect(chipFit(by('anima-turbo-11'), { soc: 'SM8650', abi: 'arm64-v8a' })).toBe(null);
    expect(chipFit(by('sdxl-illustrious'), null)).toBe(null);
    expect(chipFit(null, elite)).toBe(null);
  });
});
