import { describe, expect, it } from 'vitest';
import { cleanLook, picKey, picRequest, picStreamText, picTags, withPicSlots } from '../../src/rppics.js';

// decision 413: pictures in replies – the tags, their slots, and what the image model is asked
describe('picture tags', () => {
  const reply = 'She turns.\n\n![Mira at the gate](imagine: Mira, standing at an iron gate, rain, night)\n\n"Come in."\n![](imagine:  a candle on a table )\n![not one](https://x.example/a.png)';

  it('finds each tag, its caption and prompt, and a key that ignores case and spacing', () => {
    const t = picTags(reply);
    expect(t.map((x) => [x.caption, x.prompt])).toEqual([
      ['Mira at the gate', 'Mira, standing at an iron gate, rain, night'],
      ['', 'a candle on a table'],
    ]);
    expect(t[1].key).toBe(picKey('A candle  on a table'));
    expect(t[0].key).not.toBe(t[1].key);
    expect(picTags('![x](imagine: )')).toEqual([]);
  });

  it('a slot for each tag, marked with the nonce; a web picture is left as it is', () => {
    const { text, tags } = withPicSlots(reply, 'n1');
    expect(tags).toHaveLength(2);
    expect(text).toContain('<div class="rp-pic" data-pic="n1-0"></div>');
    expect(text).toContain('<div class="rp-pic" data-pic="n1-1"></div>');
    expect(text).toContain('![not one](https://x.example/a.png)');
    expect(text).not.toContain('imagine:');
  });

  it('while written, a finished tag shows as its caption', () => {
    expect(picStreamText('a\n![Mira at the gate](imagine: x)\n![](imagine: y)\n![half](imag')).toBe('a\n*🖼 Mira at the gate*\n*🖼 A picture*\n![half](imag');
  });
});

describe('looks', () => {
  it('keeps what a look may hold, checked; an empty one is nothing', () => {
    expect(cleanLook({ words: ' 1girl,\n silver hair ', model: 'nova', loras: [{ file: 'a.safetensors', strength: '0.8' }, { file: '../x' }], seed: '42', shape: 'portrait', size: '768', negative: 'hat', junk: 1 })).toEqual({ words: '1girl, silver hair', model: 'nova', loras: [{ file: 'a.safetensors', strength: 0.8 }], seed: 42, shape: 'portrait', size: 768, negative: 'hat' });
    expect(cleanLook({ words: ' ', seed: '', shape: 'tall', size: 300 })).toBeUndefined();
    expect(cleanLook(null)).toBeUndefined();
    expect(cleanLook({ seed: -5 })).toEqual({ seed: 0 });
  });

  const people = [
    { name: 'Mira Vale', look: { words: '1girl, silver hair, green eyes', model: 'nova', loras: [{ file: 'mira.safetensors', strength: 0.7 }], seed: 7, shape: 'portrait', size: 768 } },
    { name: 'Alex', look: { words: '1boy, short black hair', negative: 'glasses' } },
    { name: 'Tom', look: undefined },
  ];

  it('the people a tag names bring their words, in the order named; the first with settings sets them', () => {
    expect(picRequest({ caption: 'Alex and Mira', prompt: 'two people on a bridge, sunset' }, people)).toEqual({
      prompt: '1boy, short black hair, 1girl, silver hair, green eyes, two people on a bridge, sunset',
      negative: 'blurry, text, watermark, extra fingers, deformed, glasses',
      model: 'nova',
      loras: [{ name: 'mira.safetensors', weight: 0.7 }],
      seed: 7,
      shape: 'portrait',
      size: 768,
      who: ['Alex', 'Mira Vale'],
    });
  });

  it('a first name is enough, a part of a word is not, and nobody named asks for the tag alone', () => {
    expect(picRequest({ caption: '', prompt: 'mira smiling' }, people).who).toEqual(['Mira Vale']);
    expect(picRequest({ caption: '', prompt: 'Alexandria library, Tom reading' }, people)).toEqual({ prompt: 'Alexandria library, Tom reading', negative: 'blurry, text, watermark, extra fingers, deformed', who: [] });
  });
});
