// Decision 747: a card's text as one readable line. Cards from the character sites carry whole designed pages in their
// notes (<div style=…>, <style>:root{…}</style>), and the tiles, the new chat's header, the pickers and the search
// showed or searched that code. Plain string work: nothing is ever put into a page, so no script runs and no picture
// loads. One pass from left to right, whatever is in it (1 MB of open tags too), and it stops once there is enough text.
import { cardPicText } from './cardpics.js';

// what is inside these is code, or not meant to be read
const SKIP = new Set(['style', 'script', 'template', 'title', 'noscript', 'iframe', 'object', 'svg', 'math', 'textarea', 'select']);
// these stand inside a word or a line; every other tag parts words
const INLINE = new Set(['a', 'abbr', 'b', 'bdi', 'big', 'cite', 'code', 'del', 'em', 'font', 'i', 'ins', 'kbd', 'mark', 'q', 's', 'small', 'span', 'strike', 'strong', 'sub', 'sup', 'tt', 'u', 'wbr']);
const KNOWN = new Set([...SKIP, ...INLINE, 'address', 'article', 'aside', 'audio', 'blockquote', 'body', 'br', 'button', 'caption', 'center', 'col', 'dd', 'details', 'dialog', 'div', 'dl', 'dt', 'fieldset', 'figcaption', 'figure', 'footer', 'form', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'head', 'header', 'hr', 'html', 'img', 'input', 'label', 'legend', 'li', 'link', 'main', 'marquee', 'meta', 'nav', 'ol', 'option', 'p', 'picture', 'pre', 'section', 'source', 'summary', 'table', 'tbody', 'td', 'tfoot', 'th', 'thead', 'tr', 'ul', 'video']);
const NAMED = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', ensp: ' ', emsp: ' ', thinsp: ' ', shy: '', zwnj: '', zwj: '', ndash: '–', mdash: '—', hellip: '…', lsquo: '‘', rsquo: '’', ldquo: '“', rdquo: '”', laquo: '«', raquo: '»', bull: '•', middot: '·', deg: '°', times: '×', copy: '©', reg: '®', trade: '™', hearts: '♥', star: '☆', starf: '★', eacute: 'é', egrave: 'è', agrave: 'à', aacute: 'á', iacute: 'í', oacute: 'ó', uacute: 'ú', ntilde: 'ñ', ccedil: 'ç', auml: 'ä', ouml: 'ö', uuml: 'ü', Auml: 'Ä', Ouml: 'Ö', Uuml: 'Ü', szlig: 'ß' };
const entity = (all, e) => {
  if (e[0] !== '#') return Object.hasOwn(NAMED, e) ? NAMED[e] : all;
  const n = /^#x/i.test(e) ? parseInt(e.slice(2), 16) : Number(e.slice(1));
  return n > 31 && n <= 0x10ffff && !(n >= 0xd800 && n <= 0xdfff) ? String.fromCodePoint(n) : ' ';
};
const decode = (s) => (s.includes('&') ? s.replace(/&(#\d{1,7}|#x[0-9a-f]{1,6}|[a-z]{2,8});/gi, entity) : s);

/** The text without tags, comments, and what is inside <style> and <script>. Stops when `max` characters are together. */
function untag(s, max, gap = ' ') {
  if (!s.includes('<')) return s.length > max ? s.slice(0, max) : s;
  const name = /[a-z][a-z0-9:-]*/iy;
  let out = '';
  let at = 0;
  let quotes = true; // a quote that never closes: from then on a tag simply ends at the next ">"
  let open = true; // no ">" from here to the end: looked for once
  const tagEnd = (i) => {
    if (!open) return -1;
    if (quotes) {
      let q = '';
      for (let j = i; j < s.length; j++) {
        const c = s[j];
        if (q) {
          if (c === q) q = '';
        } else if (c === '>') return j;
        else if ((c === '"' || c === "'") && /[=\s]/.test(s[j - 1] || '')) q = c;
      }
      quotes = false;
    }
    const e = s.indexOf('>', i);
    if (e < 0) open = false;
    return e;
  };
  while (at < s.length && out.length < max) {
    const lt = s.indexOf('<', at);
    if (lt < 0) {
      out += s.slice(at, at + max);
      break;
    }
    if (lt > at) out += s.slice(at, Math.min(lt, at + max));
    if (s.startsWith('<!--', lt)) {
      const e = s.indexOf('-->', lt + 4);
      if (e < 0) break;
      at = e + 3;
      continue;
    }
    const close = s[lt + 1] === '/';
    name.lastIndex = lt + (close ? 2 : 1);
    const tag = name.exec(s)?.[0].toLowerCase();
    const next = tag && s[name.lastIndex];
    if (!tag ? s[lt + 1] === '!' || s[lt + 1] === '?' : next === undefined || /[\s/>]/.test(next)) {
      // a name HTML does not have ends near by, or it is no tag (looking to the text's end for each "<foo" took seconds)
      const known = !tag || KNOWN.has(tag);
      const near = known ? '' : s.slice(lt, lt + 2000);
      const e = known ? tagEnd(lt + 1) : near.includes('>') ? lt + near.indexOf('>') : -1;
      if (e >= 0 && (known || e - lt < 80 || s.slice(lt, e).includes('='))) {
        at = e + 1;
        if (!close && (tag === 'user' || tag === 'bot')) out += `{{${tag === 'bot' ? 'char' : 'user'}}}`; // the old way to write them
        else if (!tag || !INLINE.has(tag)) out += gap;
        if (!close && SKIP.has(tag) && s[e - 1] !== '/') {
          const end = new RegExp(`</${tag}(?![a-z0-9-])`, 'gi');
          end.lastIndex = at;
          const m = end.exec(s);
          if (!m) break;
          at = m.index;
        }
        continue;
      }
      // cut off inside a tag ("<div style=…"): nothing after it is text. "a <b" with no ">" anywhere is no tag
      if (e < 0 && tag && KNOWN.has(tag) && /^(?:[\s/]*$|\s+[\w:@-]+\s*=)/.test(s.slice(name.lastIndex, name.lastIndex + 200))) break;
    }
    out += '<'; // "a < b", "<3"
    at = lt + 1;
  }
  return out;
}

/**
 * A card's text to read: tags, styles, scripts, comments and pictures away, entities decoded, the marks of Markdown
 * away, white space joined. names: { char, user } fill {{char}} / {{user}}; lines: true keeps the line breaks.
 */
export function readable(text, { max = 2000, char, user, lines = false } = {}) {
  let s = typeof text === 'string' ? text : '';
  if (!s) return '';
  if (s.length > 1e6) s = s.slice(0, 1e6);
  // room: for what is still taken away below, and the cut at a word's end. A page that begins with its indents, <br>s or
  // pictures filled it and its words did not come: then once more, with more room
  let out = '';
  for (let room = max * 2 + 400; ; room = Math.min(room * 8, 40000)) {
    const r = plain(s, room, max, char, user, lines);
    out = r.text;
    if (out.length >= max || !r.cut || room >= 40000) return out;
  }
}
function plain(s, room, max, char, user, lines) {
  // a page written with &lt;div&gt; comes out as tags only once it is decoded: twice, then
  const coded = /&(?:lt|#60|#x3c);/i.test(s);
  const most = coded ? room * 10 : room;
  s = untag(s, most, lines ? '\n' : ' ');
  let cut = s.length >= most;
  s = decode(s);
  if (coded) (s = untag(s, room, lines ? '\n' : ' ')), (cut ||= s.length >= room);
  s = cardPicText(s)
    .replace(/!\[[^\]\n]{0,300}\]\([^)\n]{0,2000}(?:\)|$)/g, ' ') // a picture; one cut off too
    .replace(/\[picture(?:: [^\]\n]{0,300})?\]/g, ' ')
    .replace(/\[([^\]\n]{1,300})\]\((?:https?:|mailto:|#|\/)[^)\n]{0,2000}\)/g, '$1')
    .replace(/^[ \t]*(?:```|~~~)[^\n]*$/gm, ' ')
    .replace(/^[ \t]*(?:#{1,6}[ \t]+|(?:>[ \t]?)+|(?:[-*_=][ \t]*){3,}$)/gm, '')
    .replace(/(?<![\p{L}\p{N}*])\*{1,3}(?=\S)([^*\n]{1,500}?)\*{1,3}|(?<![\p{L}\p{N}_])_{1,3}(?=\S)([^_\n]{1,500}?)_{1,3}(?![\p{L}\p{N}_])|~~([^~\n]{1,500})~~|`+([^`\n]{1,500})`+/gu, (_, a, b, c, d) => a ?? b ?? c ?? d)
    .replace(/[\u200b\u200e\u200f\u2060\ufeff\u00ad]/g, '');
  if (char != null) s = s.replace(/\{\{char\}\}/gi, () => char);
  if (user != null) s = s.replace(/\{\{user\}\}/gi, () => user);
  s = lines ? s.replace(/[^\S\n]+/g, ' ').replace(/ ?\n ?/g, '\n').replace(/\n{3,}/g, '\n\n').trim() : s.replace(/\s+/g, ' ').trim();
  return { text: s.length > max ? s.slice(0, max).replace(/[\ud800-\udbff]$/, '').trimEnd() : s, cut };
}

const nameOf = (p) => p.card?.nickname || p.name || '';
/** The line the app wrote for a card before decision 747: the first 80 characters of its notes, code and all. */
const oldSummary = (c) => cardPicText(c.creator_notes || c.description || '').replace(/\{\{char\}\}|<BOT>/gi, () => c.nickname || c.name || '').replace(/\s+/g, ' ').trim().slice(0, 80);
/** Your own line for a character, or '' when it is the one the app made of the card: an update of the card leaves yours (decision 746). */
export function ownLine(p) {
  const d = p.description || '';
  if (!d || d === oldSummary(p.card || {}) || d === cardLine(p.card || {})) return '';
  return d.includes('<') && readable(d, { max: 400 }) !== d.replace(/\s+/g, ' ').trim() ? '' : d; // (code: of an older card)
}
/** The line the app writes for a card: the maker's notes, else how the description begins. */
export const cardLine = (c) => [c.creator_notes, c.description].map((t) => readable(t, { max: 80, char: c.nickname || c.name || '' })).find((t) => /[\p{L}\p{N}]/u.test(t)) || '';
const lineCache = new WeakMap(); // persona → its last lines
/**
 * What stands under a character's or persona's name: what you wrote there, else its card's notes, description and so
 * on – the first with words in it. '' when there are none. Asked for on every tile, so the last answer is kept.
 */
export function personaLine(p, { max = 90, user = 'you' } = {}) {
  if (!p) return '';
  let was = lineCache.get(p);
  if (!was || was.d !== p.description || was.c !== p.card || was.p !== p.prompt || was.n !== p.name || was.user !== user) lineCache.set(p, (was = { d: p.description, c: p.card, p: p.prompt, n: p.name, user, lines: {} }));
  if (was.lines[max] != null) return was.lines[max]; // (the tiles and the lists ask for different lengths)
  const c = p.card || {};
  const own = p.cardMode && p.description === oldSummary(c) ? '' : p.description;
  let line = '';
  for (const t of [own, c.creator_notes, c.description, c.personality, c.scenario, p.cardMode ? c.first_mes : p.prompt]) {
    line = t ? readable(t, { max, char: nameOf(p), user }) : '';
    if (/[\p{L}\p{N}]/u.test(line)) break;
    line = '';
  }
  return (was.lines[max] = line);
}

// a tag, an entity or a picture; not <3 and not the old way to write names
const CODE = /<(?!(?:bot|user|start)>)[a-z!/]|&(?:#\w+|[a-z]{2,8});|!\[/i;
/**
 * What a model is told of a group's member in one line: this text as it stands, but the words of the card when there is
 * code in it (a card imported before decision 747 has the first 80 characters of its page there). {{user}} stays as it is.
 */
export const memberLine = (p, text, max = 80) => (text && p.cardMode && CODE.test(text) ? personaLine(p, { max, user: null }) : text || '');

const textCache = new WeakMap(); // card → its words
/** What a character is found by: name, line, notes, creator and tags – the words, not the code around them. In lower case. */
export function personaText(p, user) {
  const c = p.card;
  let words = c && textCache.get(c);
  if (c && words == null) textCache.set(c, (words = [readable(c.creator_notes, { max: 20000 }), c.creator, ...(Array.isArray(c.tags) ? c.tags : [])].filter((t) => typeof t === 'string').join(' ')));
  return `${p.name || ''} ${personaLine(p, { user })} ${words || ''}`.toLowerCase();
}

/** The first of these texts with something to see in it: words, or a picture. */
export const firstToSee = (texts) => texts.map((t) => (typeof t === 'string' ? t.trim() : '')).find((t) => t && (/<(?:img|picture|video)\b|!\[[^\]\n]*\]\(/i.test(t) || /[\p{L}\p{N}]/u.test(readable(t, { max: 200 })))) || '';
