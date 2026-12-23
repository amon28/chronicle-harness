import { describe, expect, it } from 'vitest';
import { castVoices, chatText, isDocument, joinWav, overviewSize, readScript, readWav, scriptSystem, sourceParts, turnsOf } from '../../src/overview.js';

const wav = (rate, values, extra = 0) => {
  const b = joinWav([{ rate, pcm: Int16Array.from(values) }]);
  if (!extra) return b;
  // a LIST part before the sound, as some engines write
  const out = new Uint8Array(b.length + 8 + extra);
  out.set(b.subarray(0, 36));
  out.set([76, 73, 83, 84, extra, 0, 0, 0], 36);
  out.set(b.subarray(36), 44 + extra);
  return out;
};

describe('audio overview (decision 619)', () => {
  it('reads a chat without what is not for reading: hidden, failed, code, an earlier overview', () => {
    const t = chatText([
      { role: 'user', content: 'How long do I boil an egg?' },
      { role: 'assistant', content: `<think>hm</think>Seven minutes.\n\`\`\`js\n${'x();\n'.repeat(60)}\`\`\`` },
      { role: 'assistant', content: 'secret', hidden: true },
      { role: 'assistant', content: 'half', error: 'x' },
      { role: 'assistant', content: '**Mia:** old', overview: {} },
    ]);
    expect(t).toBe('User: How long do I boil an egg?\n\nAssistant: Seven minutes.\n[js, 61 lines]');
  });
  it('cuts a long text between paragraphs, loses nothing, and counts the notes', () => {
    const text = Array.from({ length: 40 }, (_, i) => `Paragraph ${i} ${'word '.repeat(20)}`.trim()).join('\n\n');
    const parts = sourceParts(text, 1000);
    expect(parts.every((p) => p.length <= 1000 && p.startsWith('Paragraph'))).toBe(true);
    expect(parts.join('\n\n')).toBe(text);
    expect(sourceParts('x'.repeat(2500), 1000).map((p) => p.length)).toEqual([1000, 1000, 500]);
    expect(overviewSize(['x'.repeat(360)], 2)).toEqual({ requests: 1, tokens: 550, writes: 420 });
    expect(overviewSize(parts, 2).requests).toBe(parts.length + 1);
    expect(sourceParts('  ', 100)).toEqual([]);
  });
  it('reads the script however the model marks the speakers, without its introduction or stage directions', () => {
    const r = readScript('LANG: es-MX\nHere is the script:\n\n**Mia:** Hola [laughs] a todos.\nLeo: ¿De qué va?\nsigue aquí\n- MIA: De huevos.');
    expect(r.lang).toBe('es-MX');
    expect(r.page).toBe('**Mia:** Hola a todos.\n\n**Leo:** ¿De qué va? sigue aquí\n\n**Mia:** De huevos.');
    expect(turnsOf(r.page).map((t) => t.who)).toEqual([0, 1, 0]);
    expect(readScript('I cannot do that.').page).toBe('');
    expect(turnsOf('own words\n**Leo:** yes', true)).toEqual([{ who: 0, text: 'own words' }, { who: 1, text: 'yes' }]);
    expect(scriptSystem(5)).toContain('750 words');
  });
  it('gives the two different voices of the language, never two of one speaker', () => {
    const v = [
      { name: 'en-us-x-iol-local', lang: 'en-US' },
      { name: 'en-us-x-iol-network', lang: 'en-US', network: true },
      { name: 'en-us-x-tpf-local', lang: 'en-US' },
      { name: 'en-US-language', lang: 'en-US' },
      { name: 'de-x', lang: 'de-DE' },
    ];
    expect(castVoices([], v, { lang: 'en', main: 'en-us-x-tpf-local', engine: 'g' })).toEqual([{ name: 'en-us-x-tpf-local', engine: 'g' }, { name: 'en-us-x-iol-local', engine: 'g' }]);
    expect(castVoices([null, { name: 'en-us-x-iol-local' }], v, { lang: 'en' })[0].name).toBe('en-us-x-tpf-local');
    expect(castVoices([], v, { lang: 'de' })).toEqual([{ name: 'de-x' }, { name: 'de-x' }]); // one voice: it says both
    expect(castVoices([], v, { lang: 'th' })).toEqual([null, null]);
    expect(castVoices([], [{ name: 'a' }, { name: 'b' }], { main: 'b', all: true }).map((x) => x.name)).toEqual(['b', 'a']);
  });
  it('joins the sounds into one file, also of two engines', () => {
    expect([...readWav(wav(8000, [1, -2, 3], 6)).pcm]).toEqual([1, -2, 3]);
    const both = readWav(joinWav([{ rate: 8000, pcm: Int16Array.from([0, 100]) }, { rate: 16000, pcm: Int16Array.from([7]) }], 0.001));
    expect(both.rate).toBe(16000);
    expect(both.pcm.length).toBe(4 + 16 + 1);
    expect([...both.pcm.slice(0, 4)]).toEqual([0, 50, 100, 100]);
    expect(both.pcm.at(-1)).toBe(7);
    expect(readWav(new Uint8Array(50))).toBeNull();
  });
  it('is offered for documents, not for code or tables', () => {
    expect(['a.pdf', 'b.DOCX', 'notes.md', 'x.py', 'y.csv', 'noext'].map(isDocument)).toEqual([true, true, true, false, false, false]);
  });
});
