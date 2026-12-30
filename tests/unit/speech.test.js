import { describe, it, expect } from 'vitest';
import { closedUpto, speechText as st509 } from '../../src/speech.js';
describe('voice mode reads a growing reply filtered as one (decision 509)', () => {
  it('stops where a quote or an *action* is still open', () => {
    const s = '*She walks to the door. She sighs.* "Fine. Suit yourself." He';
    expect(s.slice(0, closedUpto(s))).toBe('*She walks to the door. She sighs.* "Fine. Suit yourself." ');
    expect(closedUpto('*She walks to the door. She')).toBe(0); // the action is still open
    expect(closedUpto('"Fine. Suit')).toBe(0); // so is the quote
    expect(closedUpto('**Bold.** Next')).toBe(10); // **bold** is no action
  });
  it('strict dialogue-only says nothing for narration alone', () => {
    expect(st509('She walks to the door and sighs.', { dialogueOnly: true, strict: true })).toBe('');
    expect(st509('She walks to the door and sighs.', { dialogueOnly: true })).toBe('She walks to the door and sighs.');
    expect(st509('She sighs. "Fine, suit yourself."', { dialogueOnly: true, strict: true })).toBe('Fine, suit yourself.');
  });
});

// decision 722: speech in the quotation marks of other languages. Before, „…“ read everything, and „…", »…« the narration
describe('dialogue only, in the quotation marks of other languages', () => {
  const only = (t) => st509(t, { dialogueOnly: true, strict: true });
  it.each([
    ['German', '„Hallo“, sagte er. Er lachte. „Komm mit!“', 'Hallo … Komm mit!'],
    ['German, closed with a plain one', '„Hallo", sagte er. „Komm mit!"', 'Hallo … Komm mit!'],
    ['Polish', '„Dobrze”, powiedział. „Chodź!”', 'Dobrze … Chodź!'],
    ['German books', '»Hallo«, sagte er. »Komm mit!«', 'Hallo … Komm mit!'],
    ['French', '« Bonjour », dit-il. « Viens ! »', 'Bonjour … Viens !'],
    ['Japanese', '「行こう」と彼は言った。「『雪』だ」', '行こう … 『雪』だ'],
    ['German, an inch mark inside', '„Das 27" Display ist da“, sagte er. „Gut!“', 'Das 27" Display ist da … Gut!'],
    ['German, a number at the end', '„Ich bin 27", sagte er. „Und ich 30" sagte sie. „Gut!“', 'Ich bin 27 … Und ich 30 … Gut!'],
    ['German, a number at the end of the last one', 'Er rief: „Bus 27" und lief. Dann kam sie.', 'Bus 27'],
    ['German, a quote over two paragraphs', '„Eins.\n\n„Zwei.“ Er ging.', 'Eins.\n„Zwei.'],
    ['one inside another', '„Er sagte »ja« zu mir“, sagte sie.', 'Er sagte »ja« zu mir'],
    ['English', '“Hello,” he said. "Come!"', 'Hello, … Come!'],
  ])('%s', (_, md, said) => expect(only(md)).toBe(said));
  it('an inch mark while it is written: nothing is said that changes later', () => {
    const md = '„Das 27" Display ist da. Es ist gut.“ Er ging. „Na! 30" sagte sie. „Ja.“ Er nickte. ';
    let was = '';
    for (let i = 1; i <= md.length; i++) {
      const now = only(md.slice(0, closedUpto(md.slice(0, i))));
      expect(now.startsWith(was)).toBe(true);
      was = now;
    }
    expect(was).toBe('Das 27" Display ist da. Es ist gut. … Na! 30 … Ja.');
  });
  it('quotes that are opened and never closed do not hold the app up', () => {
    for (const c of '„“«»「『') {
      for (const md of [`${c}Komm mit. \n`.repeat(9000), c.repeat(100000)]) {
        const t = performance.now();
        only(md);
        closedUpto(md);
        expect(performance.now() - t).toBeLessThan(400);
      }
    }
  });
  it('while it is written, a quote that is still open waits, and what was said stays as it was', () => {
    for (const md of ['„Hallo! Du“, sagte er. „Komm mit! Los!“ Er ging. „Na“, sagte sie. ', '»Hallo! Du«, sagte er. »Komm mit! Los!« Er ging. »Na«, sagte sie. ']) {
      expect(closedUpto(md.slice(0, 9))).toBe(0);
      expect(md.slice(0, closedUpto(md.slice(0, 35)))).toMatch(/sagte er\. $/);
      let was = '';
      for (let i = 1; i <= md.length; i++) {
        const now = only(md.slice(0, closedUpto(md.slice(0, i))));
        expect(now.startsWith(was)).toBe(true);
        was = now;
      }
      expect(was).toBe('Hallo! Du … Komm mit! Los! … Na');
    }
  });
});
