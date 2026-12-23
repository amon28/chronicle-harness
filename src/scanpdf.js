// A scanned PDF (decision 614): its pages are pictures, with no text to take out. A model that sees pictures gets the
// pages you choose as pictures; how many, how big and roughly what they cost is said before anything is attached.
// The app has no text recognition of its own, so for other models it says so instead of pretending.

/** Pages attached in one go at most: each is sent again with the next message too, and providers cap a request's pictures. */
export const SCAN_MAX_PAGES = 20;
/** The longest side a page is drawn at: small print stays readable, and it is what the models scale to anyway. */
export const SCAN_SIDE = 1536;
/** Tokens for one page at that size, rounded up: providers count between about 1,000 and 2,200. */
export const SCAN_PAGE_TOKENS = 2000;
/** A PDF whose pages hold only a stamp ("Scanned with…", a page number) is a scan as much as one with no text at all. */
export const looksScanned = (chars, pageCount) => pageCount > 0 && chars < 40 * pageCount;

/** "1-3, 7" → [1, 2, 3, 7]; throws an Error in plain words when it is no list of this file's pages. */
export function parsePages(text, count, max = SCAN_MAX_PAGES) {
  const out = new Set();
  const parts = String(text || '').replace(/\s*[-–]\s*/g, '-').split(/[,;\s]+/).filter(Boolean);
  if (!parts.length) throw new Error('Type the pages, e.g. 1-3, 7');
  for (const p of parts) {
    const m = /^(\d+)(?:-(\d+))?$/.exec(p);
    if (!m) throw new Error(`"${p}" is not a page – type them like 1-3, 7`);
    const a = +m[1];
    const b = m[2] ? +m[2] : a;
    if (a < 1 || b < a || b > count) throw new Error(`The file has pages 1 to ${count}`);
    for (let i = a; i <= b; i++) {
      out.add(i);
      if (out.size > max) throw new Error(`At most ${max} pages at a time`);
    }
  }
  return [...out].sort((a, b) => a - b);
}

/** [1, 2, 3, 7] → "1–3, 7" */
export function pageRanges(pages) {
  const out = [];
  for (const p of [...pages].sort((a, b) => a - b)) {
    const last = out[out.length - 1];
    if (last && last[1] === p - 1) last[1] = p;
    else out.push([p, p]);
  }
  return out.map(([a, b]) => (a === b ? `${a}` : `${a}–${b}`)).join(', ');
}

/** What n pages cost: "about 6,000 tokens (≈ $0.02)". price: USD per million input tokens, when it is known. */
export function scanCost(n, price) {
  const t = n * SCAN_PAGE_TOKENS;
  const usd = price > 0 ? (t * price) / 1e6 : 0;
  return `about ${t.toLocaleString('en-US')} tokens${usd ? ` (≈ $${usd < 0.01 ? usd.toFixed(3) : usd.toFixed(2)})` : ''}`;
}

/** The numbers offered first: all of a short file, else its first pages. → [count, …] */
export const scanPresets = (pageCount, max = SCAN_MAX_PAGES) => (pageCount <= 5 ? [pageCount] : pageCount <= max ? [pageCount, 5] : [5, max]);

/** What the model reads about the file itself, beside the pictures of its pages. */
export function scanText({ name, pageCount, pages }) {
  if (!pages?.length) return `(${name}: a scanned PDF, ${pageCount} page${pageCount === 1 ? '' : 's'} – its pages are pictures, there is no text in the file)`;
  return `(${name}: a scanned PDF, ${pageCount} page${pageCount === 1 ? '' : 's'} – page${pages.length === 1 ? '' : 's'} ${pageRanges(pages)} ${pages.length === 1 ? 'is' : 'are'} attached as picture${pages.length === 1 ? '' : 's'}${pages.length < pageCount ? '; the others were not sent' : ''})`;
}
