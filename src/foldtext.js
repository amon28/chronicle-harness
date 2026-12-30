// Search without the marks on letters (decision 744): "cafe" finds "Café", "zoe" finds "Zoë", and "café" finds "cafe" as well.
// The words you type become a pattern that also takes the marked letters, and the text is searched as it is: nothing is made
// of it or kept beside it, and a match is where its letters are, also behind an İ or in a text whose marks stand on their
// own (e + ´). Only marks: ß, æ and ligatures stay what they are, and й, ї or が are letters of their own (a stress mark, за́мок, is not one).
const MARKS = '\\u0300-\\u036f';
const OWN = { ø: 'o', ł: 'l', đ: 'd', ı: 'i', ς: 'σ' }; // no marks to Unicode, but written without them all the same
function baseOf(low) {
  const b = low.normalize('NFD')[0];
  return OWN[b] || b;
}
let forms = null; // letter without marks → every form of it, both cases
function formsOf(c) {
  if (!forms) {
    forms = new Map();
    const add = (from, to) => {
      for (let i = from; i <= to; i++) {
        const ch = String.fromCharCode(i);
        const low = ch.toLowerCase()[0]; // (İ becomes i and a dot)
        const base = baseOf(low);
        if (/\p{L}/u.test(ch)) forms.set(base, (forms.get(base) || '') + ch);
      }
    };
    for (const [a, b] of [[0x41, 0x5a], [0x61, 0x7a], [0xc0, 0x24f], [0x370, 0x3ff], [0x1e00, 0x1fff]]) add(a, b); // Latin, Greek
    forms.set('е', 'еЕёЁ');
  }
  const all = forms.get(baseOf(c.toLowerCase()[0]));
  return all?.includes(c) ? all : '';
}
const esc = (s) => s.replace(/[.*+?^${}()|[\]\\/-]/g, '\\$&');
const PARTS = /[\u0300-\u036f\u1100-\u11ff\u3099\u309a]/; // letters written in parts
const LONGEST = 100; // a pasted page is found by its beginning (1,000 took a minute in 10 MB of one letter)
const joined = new Map();
/** The marks that make another letter of this one (и + ̆ = й, か + ゙ = が). */
function joinsOf(c) {
  if (!joined.has(c)) joined.set(c, c.length > 1 || c < '\x80' ? '' : Array.from({ length: 0x72 }, (_, i) => String.fromCharCode(i < 0x70 ? 0x300 + i : 0x3099 + i - 0x70)).filter((m) => (c + m).normalize('NFC').length === 1).join(''));
  return joined.get(c);
}
/** The pattern for what was typed, or null for nothing. */
export function searchPattern(q) {
  let src = '';
  const typed = String(q || '').slice(0, LONGEST);
  for (const c of PARTS.test(typed) ? typed.normalize('NFC') : typed) {
    if (/[\u0300-\u036f]/.test(c)) continue; // a mark with no letter in one piece
    const all = c.length === 1 ? formsOf(c) : '';
    if (all) src += `[${all}][${MARKS}]*`;
    else {
      const both = [...new Set([c, c.toLowerCase(), c.toUpperCase()])].filter((x) => x.length === c.length);
      const parts = both.map((x) => x.normalize('NFD')).filter((x) => x.length > c.length); // 가 or が in parts, but not the beginning of 갈
      const one = both.length > 1 ? (c.length > 1 ? `(?:${both.join('|')})` : `[${both.map(esc).join('')}]`) : esc(c);
      const joins = [...new Set(both.map(joinsOf).join(''))].join('');
      const whole = joins ? `${one}(?![${joins}])` : one;
      src += (parts.length ? `(?:${whole}|(?:${parts.join('|')})(?![\\u11a8-\\u11ff]))` : whole) + `[${MARKS}]*`;
    }
  }
  return src ? new RegExp(src, 'g') : null;
}
/** The first place in the text, from `start` on: [from, to], or null. */
export function findIn(text, rx, start = 0) {
  if (!rx) return null;
  rx.lastIndex = start;
  const m = rx.exec(text);
  return m && [m.index, m.index + m[0].length];
}
/** The first place where it begins a word ("cat" is not in "locate"). → its index or -1 */
export function wordStart(text, rx) {
  let inside = null; // can a word begin inside a place ("b-b" in "ab-b-b")?
  for (let h = findIn(text, rx); h; h = findIn(text, rx, inside ? h[0] + 1 : h[1])) {
    const before = h[0] && text.codePointAt(h[0] - (/[\udc00-\udfff]/.test(text[h[0] - 1]) && h[0] > 1 ? 2 : 1));
    if (!before || !/[\p{L}\p{N}\u0300-\u036f]/u.test(String.fromCodePoint(before))) return h[0];
    inside ??= /[^\p{L}\p{N}\u0300-\u036f]/u.test(text.slice(...h));
  }
  return -1;
}
