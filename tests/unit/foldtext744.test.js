import { describe, it, expect } from 'vitest';
import { findIn, searchPattern, wordStart } from '../../src/foldtext.js';
import { searchChats } from '../../src/context.js';

/** What a search marks in the text. */
const marks = (text, q) => {
  const rx = searchPattern(q);
  const out = [];
  for (let h = findIn(text, rx); h; h = findIn(text, rx, h[1])) out.push(text.slice(...h));
  return out;
};
describe('search without the marks on letters (decision 744)', () => {
  it('both ways, and in parts', () => {
    expect(marks('A Café, a CAFÉ and a cafe', 'cafe')).toEqual(['Café', 'CAFÉ', 'cafe']);
    expect(marks('A Café and a cafe', 'café')).toEqual(['Café', 'cafe']);
    expect(marks('Zoë and Zoe', 'zoe')).toEqual(['Zoë', 'Zoe']);
    expect(marks('one Cafe\u0301, two', 'cafe')).toEqual(['Cafe\u0301']);
    expect(marks('one Café, two', 'cafe\u0301')).toEqual(['Café']);
    expect(marks('Zoe\u0308 e\u0302\u0301 then Bar', 'bar')).toEqual(['Bar']);
    expect(marks('Łódź, Øre, Đà Nẵng, Việt', 'lodz').concat(marks('Øre', 'ore'), marks('Đà Nẵng', 'da nang'), marks('Việt', 'viet'), marks('Vie\u0323\u0302t.', 'viet'))).toEqual(['Łódź', 'Øre', 'Đà Nẵng', 'Việt', 'Vie\u0323\u0302t']);
    expect(marks('x\u030cy', 'xy')).toEqual(['x\u030cy']);
  });
  it('marks the right letters behind ones that change their length', () => {
    expect(marks('İstanbul and İzmir, then Café', 'cafe')).toEqual(['Café']);
    expect(marks('İstanbul', 'istanbul')).toEqual(['İstanbul']);
    expect(marks('Straße ẞ ﬁne æon, Café', 'cafe')).toEqual(['Café']);
    expect(marks('Straße', 'straß')).toEqual(['Straß']);
    expect(marks('👩‍👩‍👧 🇫🇷 ❤️ 1️⃣ Cafe\u0301 👍🏽', 'cafe')).toEqual(['Cafe\u0301']);
    expect(marks('👍🏽 ok', '👍🏽')).toEqual(['👍🏽']);
  });
  it('letters of their own stay apart, and are found in parts too', () => {
    expect(marks('мой', 'мои')).toEqual([]);
    expect(marks('Мои\u0306', 'мой')).toEqual(['Мои\u0306']);
    expect(marks('Ёлка', 'елка')).toEqual(['Ёлка']);
    expect(marks('がく', 'かく')).toEqual([]);
    expect(marks('か\u3099く', 'がく')).toEqual(['か\u3099く']);
    expect(marks('카페에서 만나요', '카페')).toEqual(['카페']);
    expect(marks('카페에서 만나요'.normalize('NFD'), '카페')).toEqual(['카페'.normalize('NFD')]);
    expect(marks('갈', '가')).toEqual([]);
    expect(marks('ΣΟΦΌΣ', 'σοφος')).toEqual(['ΣΟΦΌΣ']);
    expect(marks('हिन्दी में', 'हिन्दी')).toEqual(['हिन्दी']);
  });
  it('any text finds itself, in one piece and in parts, and signs are signs', () => {
    for (const t of ['İ é e\u0301x ẞ ﬁ ǅ ệ 한 👩‍👧 が й', 'a.b*c [x](y) \\d $1 ^ - /', 'क़लम', 'ǆ Ω ŉ']) {
      expect(marks(t, t), t).toEqual([t]);
      expect(marks(t.normalize('NFD'), t.normalize('NFC')), t).toEqual([t.normalize('NFD')]);
      expect(marks(t.normalize('NFC'), t.normalize('NFD')), t).toEqual([t.normalize('NFC')]);
    }
    expect(marks('abc', 'a.c')).toEqual([]);
    expect(searchPattern('')).toBe(null);
    expect(findIn('x', null)).toBe(null);
    expect(marks('\ud83d é', 'e')).toEqual(['é']);
  });
  it('a pasted page is looked for by its beginning, not refused', () => {
    const page = 'Où est passé le café ? '.repeat(9000);
    expect(marks(page, page).length).toBeGreaterThan(0);
  });
  // review of 744: a letter that is not Latin or Greek, or a number, with a mark on it was not found by itself, and not without it
  it('a stress mark, and a mark on any other letter or a number', () => {
    expect(marks('за\u0301мок и замок', 'замок')).toEqual(['за\u0301мок', 'замок']);
    expect(marks('за\u0301мок и замок', 'за\u0301мок')).toEqual(['за\u0301мок', 'замок']);
    expect(marks('\u0254\u0303 3\u0302', '\u0254\u0303 3\u0302')).toEqual(['\u0254\u0303 3\u0302']);
    expect(marks('и\u0306', 'и')).toEqual([]);
  });
  it('ı and i, also with a mark on a letter that is one of its own', () => {
    expect(marks('Diyarbakır DİYARBAKIR', 'diyarbakir')).toEqual(['Diyarbakır', 'DİYARBAKIR']);
    expect(marks('ISPARTA', 'ısparta')).toEqual(['ISPARTA']);
    expect(marks('Ǿre', 'ore')).toEqual(['Ǿre']);
  });
  it('no freeze: one letter over and over, and nearly the same words looked for (7 s before)', () => {
    const t0 = Date.now();
    for (const [text, q] of [['a'.repeat(4e6), 'a'.repeat(999) + 'b'], [('a' + '\u0301'.repeat(200)).repeat(5000), 'a'.repeat(99) + 'b'], ['가'.repeat(2e5), '가'.repeat(500) + '나']]) findIn(text, searchPattern(q));
    expect(Date.now() - t0).toBeLessThan(3000);
  });
  it('a word begins where no letter is before it', () => {
    expect(wordStart('un décafé, café', searchPattern('cafe'))).toBe(11);
    expect(wordStart('decafe', searchPattern('cafe'))).toBe(-1);
    expect(wordStart('👍café', searchPattern('cafe'))).toBe(2);
    expect(wordStart('ab-b-b', searchPattern('b-b'))).toBe(3); // it begins inside a place that was none
  });
  it('the assistant’s search_chats finds them too, with the place in its snippet', () => {
    const far = 'e\u0301'.repeat(400);
    const convs = [{ id: 'a', title: 'x', messages: [{ role: 'user', content: `${far} We met at the Café Müller.` }] }, { id: 'b', title: 'Zoë', messages: [{ role: 'user', content: 'nothing here' }] }];
    expect(searchChats(convs, 'cafe muller')[0].id).toBe('a');
    expect(searchChats(convs, 'cafe muller')[0].snippet).toContain('Café Müller');
    expect(searchChats(convs, 'café')[0].id).toBe('a');
    expect(searchChats(convs, 'zoe').map((h) => h.id)).toEqual(['b']);
  });
});
