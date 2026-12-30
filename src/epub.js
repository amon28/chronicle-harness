// A book (.epub) as chapters, for the Voice Studio (decision 665): in the order its own list has them. Pure.
import { unzipSync } from 'fflate';
const NAMED = { lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', shy: '', mdash: '—', ndash: '–', hellip: '…', lsquo: '‘', rsquo: '’', ldquo: '“', rdquo: '”', amp: '&' };
const xmlText = (s) => s.replace(/&(?:#(\d+)|#x([\da-f]+)|(\w+));/gi, (all, d, h, n) => (n ? NAMED[n.toLowerCase()] ?? all : String.fromCodePoint(Math.min(0x10ffff, d ? +d : parseInt(h, 16)))));

const attr = (tag, name) => xmlText(new RegExp(`\\b${name}\\s*=\\s*["']([^"']*)["']`, 'i').exec(tag)?.[1] || '');
function pathOf(base, href) {
  const out = [];
  for (const p of `${base}${decodeURIComponent(href.split('#')[0])}`.split('/')) p === '..' ? out.pop() : p && p !== '.' && out.push(p);
  return out.join('/');
}
const words = (html) =>
  xmlText(html.replace(/<(script|style|head)\b[\s\S]*?<\/\1>/gi, '').replace(/<\/(p|div|h\d|li|blockquote|tr)>|<br\s*\/?>/gi, '\n\n').replace(/<[^>]*>/g, '')).replace(/[^\S\n]+/g, ' ').replace(/ ?\n ?/g, '\n').replace(/\n{2,}/g, '\n\n').trim();
/** → [{ title, text }] */
export function epubChapters(bytes) {
  const z = unzipSync(bytes, { filter: (f) => /\.(xml|opf|x?html?)$/i.test(f.name) && f.originalSize < 20e6 });
  const get = (n) => (z[n] ? new TextDecoder().decode(z[n]) : '');
  const opf = attr(/<rootfile\b[^>]*>/i.exec(get('META-INF/container.xml'))?.[0] || '', 'full-path') || Object.keys(z).find((n) => /\.opf$/i.test(n)) || '';
  const book = get(opf);
  const base = opf.includes('/') ? opf.slice(0, opf.lastIndexOf('/') + 1) : '';
  const files = new Map([...book.matchAll(/<(?:\w+:)?item\b[^>]*>/gi)].map((m) => [attr(m[0], 'id'), attr(m[0], 'href')]));
  const out = [];
  for (const m of book.matchAll(/<(?:\w+:)?itemref\b[^>]*>/gi)) {
    const html = get(pathOf(base, files.get(attr(m[0], 'idref')) || ''));
    const text = words(html);
    if (!/\p{L}/u.test(text)) continue;
    out.push({ title: words(/<h[1-3]\b[^>]*>([\s\S]*?)<\/h[1-3]>/i.exec(html)?.[1] || '').replace(/\s+/g, ' ').slice(0, 80) || text.slice(0, 40), text });
  }
  return out;
}
