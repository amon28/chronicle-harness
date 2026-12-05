import { describe, expect, it } from 'vitest';
import { markdownHtml, tildeNotes } from '../../src/markdown.js';

// "~~~[OOC: …]~~~" in a roleplay reply became an empty code box (decision 285)
describe('a note set apart with tildes is not a code box', () => {
  it('one line', () => {
    const h = markdownHtml('She looked away.\n\n~~~[OOC: instructional texts here]~~~\n\nThen she left.');
    expect(h).not.toContain('<pre');
    expect(h).toContain('<span class="ooc-note">[OOC: instructional texts here]</span>');
    expect(h).toContain('Then she left.');
  });
  it('more closing tildes, and markup in it is text', () => {
    expect(tildeNotes('~~~~(OOC: <b>bold</b> & co)~~~~')).toBe('<span class="ooc-note">(OOC: &lt;b&gt;bold&lt;/b&gt; &amp; co)</span>');
  });
  it('over several lines, when it opens with a bracket', () => {
    expect(tildeNotes('~~~[OOC: first\nsecond]~~~\nafter')).toBe('<span class="ooc-note">[OOC: first<br>second]</span>\nafter');
  });
  it('real code blocks stay code', () => {
    for (const t of ['~~~python\nprint(1)\n~~~', '~~~\nplain\n~~~', '```js\nconst a = "~~~x~~~";\n```', '~~~\n~~~[OOC: inside code]~~~\n~~~']) {
      expect(tildeNotes(t)).toBe(t);
      expect(markdownHtml(t)).toContain('<pre');
    }
  });
  it('a bracketed opening never closed stays as written', () => {
    expect(tildeNotes('~~~[weird\nno end')).toBe('~~~[weird\nno end');
  });
});
