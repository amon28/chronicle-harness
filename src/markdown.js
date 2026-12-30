// Markdown → sanitized HTML with code boxes (language label, copy, syntax
// highlighting) and a "Preview" button for HTML/SVG code.
import { marked } from 'marked';
import DOMPurify from 'dompurify';
import hljs from 'highlight.js/lib/common';
import { isRichHtml, ownIds, plainCss, scopeCss } from './richhtml.js';
import { cardPicHtml } from './cardpics.js';
import { webAddress, webAddresses } from './webpics.js';
import { POINT_SCRIPT } from './pointpage.js';
import { plainFences } from './userfence.js';
import { speedSwitch } from './speedswitch.js';

const keepMath = speedSwitch({ id: 'keep-math', group: 'chats', name: 'Keep drawn formulas while a reply is written' });
/** A Map of the results used last: at most `items` of them, and `chars` characters of keys and HTML in all. */
export function lastUsed(items, chars) {
  const all = new Map();
  let size = 0;
  const drop = (key) => {
    size -= key.length + (all.get(key)?.html.length || 0);
    all.delete(key);
  };
  return {
    get(key) {
      const v = all.get(key);
      if (v !== undefined) {
        all.delete(key);
        all.set(key, v);
      }
      return v;
    },
    set(key, v) {
      if (all.has(key)) drop(key);
      all.set(key, v);
      size += key.length + (v?.html.length || 0);
      while (all.size > items || size > chars) drop(all.keys().next().value);
    },
    get count() {
      return all.size;
    },
  };
}

marked.setOptions({ gfm: true, breaks: true });
// a picture kept from a character's text (decision 430): drawn from the app's store by hydrateRich – a card-pic: address
// would be removed by the sanitizer as an unknown kind of link
marked.use({
  renderer: {
    image({ href, text }) {
      const m = /^card-pic:([0-9a-f]{16})$/.exec(String(href || '').trim());
      return m ? `<img class="card-pic" data-card-pic="${m[1]}" alt="${String(text || '').replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;')}">` : false;
    },
  },
});

// ---------- math: $…$, $$…$$, \(…\), \[…\] → placeholders rendered later by KaTeX ----------
const escAttr = (s) => s.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');
const mathEl = (tex, block) => `<${block ? 'div' : 'span'} class="math${block ? ' math-block' : ''}" data-tex="${escAttr(tex)}">${escAttr(tex)}</${block ? 'div' : 'span'}>`;
const MATH_ENVS = 'align|aligned|equation|gather|gathered|multline|alignat|cases|matrix|pmatrix|bmatrix|split';
marked.use({
  extensions: [
    {
      name: 'mathBlock',
      level: 'block',
      start(src) {
        let i = src.search(/\$\$|\\\[/);
        // \begin{…} only at the start of a line: inside a $…$ formula it stays part of that formula
        const b = /(?:^|\n)[ \t]*(\\begin\{)/.exec(src);
        const at = b ? b.index + b[0].length - b[1].length : -1;
        if (at >= 0 && (i < 0 || at < i)) i = at;
        return i < 0 ? undefined : i;
      },
      tokenizer(src) {
        const m = /^\$\$([\s\S]+?)\$\$[ \t]*(?:\n|$)/.exec(src) || /^\\\[([\s\S]+?)\\\][ \t]*(?:\n|$)/.exec(src);
        if (m) return { type: 'mathBlock', raw: m[0], text: m[1].trim() };
        // a bare \begin{align}…\end{align} (no $$ around it) is display maths too (decision 275)
        const env = new RegExp(`^[ \\t]{0,3}\\\\begin\\{(${MATH_ENVS})(\\*?)\\}[\\s\\S]+?\\\\end\\{\\1\\2\\}[ \\t]*(?:\\n|$)`).exec(src);
        if (env) return { type: 'mathBlock', raw: env[0], text: env[0].trim() };
      },
      renderer: (t) => mathEl(t.text, true),
    },
    {
      name: 'mathInline',
      level: 'inline',
      start(src) {
        // a $ right after a letter or digit ("200$") is a price, not the start of a formula
        const i = src.search(/(?<![\p{L}\p{N}\\])\$|\\\(/u);
        return i < 0 ? undefined : i;
      },
      tokenizer(src, tokens) {
        const before = String(tokens?.at(-1)?.raw || '').slice(-1);
        let m = /^\$\$([^$]+?)\$\$/.exec(src);
        if (m) return { type: 'mathInline', raw: m[0], text: m[1].trim(), display: true };
        m = /^\\\(([\s\S]+?)\\\)/.exec(src);
        if (m) return { type: 'mathInline', raw: m[0], text: m[1].trim() };
        // $x$ – but not prices like "$5 and $10": no space inside the delimiters, no digit right after
        // …nor "200$. Now I want … 100$": a $ right after a letter or digit opens nothing, and words in a row with no
        // maths in them (\, ^, _, =, +, braces) are a sentence between two prices
        if (/[\p{L}\p{N}]/u.test(before)) return undefined;
        m = /^\$(?!\s)((?:\\\$|[^$\n])+?)(?<!\s)\$(?![\d\w])/.exec(src);
        const prose = (t) => /[\p{L}]{2,}\s+[\p{L}]{2,}\s+[\p{L}]{2,}\s+[\p{L}]{2,}/u.test(t) && !/[\\^_=+{}]/.test(t);
        if (m && !/^\d+([.,]\d+)?$/.test(m[1]) && !prose(m[1])) return { type: 'mathInline', raw: m[0], text: m[1] };
      },
      renderer: (t) => mathEl(t.text, t.display),
    },
  ],
});

// ---------- what marked would take for HTML but is not (decision 275) ----------
// `vector<int>`, `#include <iostream>`, `<T>`, `HashMap<String, List<Integer>>` outside code were parsed by marked as
// HTML tags, and DOMPurify then removed them – the reply lost them. Before marked, a `<name…>` outside code spans,
// fences and formulas is escaped when name is not an HTML (or SVG/MathML) tag DOMPurify keeps; a real tag right
// after a word (`List<b>`) is escaped too unless its closing tag follows. Real HTML (<details>, <br>, <kbd>…) works,
// and so does a made-up tag that is opened and closed (<scene>…</scene>: its text shows, as before).
const HTML_TAGS = new Set(
  ('a abbr acronym address area article aside audio b bdi bdo big blink blockquote body br button canvas caption center cite code col colgroup ' +
    'content data datalist dd decorator del details dfn dialog dir div dl dt element em fieldset figcaption figure font footer form h1 h2 h3 h4 h5 h6 ' +
    'head header hgroup hr html i img input ins kbd label legend li main map mark marquee menu menuitem meter nav nobr ol optgroup option output p ' +
    'picture pre progress q rp rt ruby s samp section select shadow small source spacer span strike strong style sub summary sup table tbody td ' +
    'template textarea tfoot th thead time tr track tt u ul var video wbr svg g path circle rect line polyline polygon ellipse text tspan defs ' +
    'lineargradient radialgradient stop use symbol clippath mask pattern filter image title desc math mi mn mo ms mrow msup msub mfrac msqrt semantics ' +
    'annotation script iframe object embed link meta base noscript frame frameset')
    .split(' '),
);
const TAG_RX = /<(\/?)([A-Za-z][\w-]*)(?=[\s/>,])/g;
function escapeTagsIn(seg, whole) {
  return seg.replace(TAG_RX, (m, close, name, at, str) => {
    const n = name.toLowerCase();
    // an unknown tag that is opened and closed (<scene>…</scene>) is left to DOMPurify as before: its text stays, the tags go
    if (!HTML_TAGS.has(n)) return new RegExp(`</${n}\\s*>`, 'i').test(whole) && new RegExp(`<${n}[\\s>]`, 'i').test(whole) ? m : '&lt;' + close + name;
    if (!close && /[\w$]/.test(str[at - 1] || '') && !new RegExp(`</${n}\\s*>`, 'i').test(whole)) return '&lt;' + name;
    return m;
  });
}
/** Escape stray `<word>` outside code (fenced, indented, `spans`) and maths, so marked leaves them as text. */
export function escapeStrayTags(text) {
  const src = String(text || '');
  if (!src.includes('<')) return src;
  const lines = src.split('\n');
  let fence = null;
  const out = [];
  let prose = [];
  const flush = () => {
    if (!prose.length) return;
    const block = prose.join('\n');
    // code spans and formulas are kept as they are
    out.push(block.replace(/(`+)[\s\S]*?[^`]\1(?!`)|`[^`]`|\$\$[\s\S]*?\$\$|(?<![\p{L}\p{N}\\])\$[^$\n]+\$|\\\([\s\S]*?\\\)|([^`$\\]+|[`$\\])/gu, (m, _t, plain) => (plain ? escapeTagsIn(plain, src) : m)));
    prose = [];
  };
  for (const l of lines) {
    const f = /^[ \t]{0,3}(`{3,}|~{3,})/.exec(l);
    if (fence) {
      out.push(l);
      if (f && f[1][0] === fence[0] && f[1].length >= fence.length && !l.trim().slice(f[1].length).trim()) fence = null;
      continue;
    }
    if (f) {
      flush();
      fence = f[1];
      out.push(l);
      continue;
    }
    // indented code (4 spaces or a tab, not a nested list item) stays as written
    if (/^( {4,}|\t)/.test(l) && !/^\s+([-*+]|\d+[.)])\s/.test(l) && (!prose.length || !prose.at(-1).trim())) {
      flush();
      out.push(l);
      continue;
    }
    prose.push(l);
  }
  flush();
  return out.join('\n');
}

/**
 * A `|` inside $…$ in a table row split the cell: `| $P(a|b)$ | x |` had three cells. It is written `\|` there,
 * which the table takes as a literal bar and gives back to the formula as `|` (decision 275).
 */
export function protectTableMath(text) {
  const src = String(text || '');
  if (!src.includes('|') || !src.includes('$')) return src;
  let fence = null;
  return src
    .split('\n')
    .map((l) => {
      const f = /^[ \t]{0,3}(`{3,}|~{3,})/.exec(l);
      if (fence) {
        if (f && f[1][0] === fence[0]) fence = null;
        return l;
      }
      if (f) {
        fence = f[1];
        return l;
      }
      if (!/^\s*\|.*\|\s*$/.test(l)) return l;
      return l.replace(/(`+)[\s\S]*?\1|\$\$[^$]+\$\$|(?<![\p{L}\p{N}\\])\$[^$\n]+\$/gu, (m, tick) => (tick ? m : m.replace(/(?<!\\)\|/g, '\\|')));
    })
    .join('\n');
}

/**
 * "~~~[OOC: …]~~~" is not a code box (decision 285). A roleplay model sets a note apart with tildes. Markdown takes a
 * line that starts with ~~~ as the start of a code block, with the whole note as its "language", so the note
 * vanished into an empty box. Shown as a dimmed note instead:
 * - a ~~~ run with text after it that closes on the same line;
 * - an opening whose "language" starts with [ or ( (a note, not a language) that closes on a later line.
 * A real code block (~~~python, or ~~~ alone) is left as it is.
 */
const escText = (t) => t.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const noteSpan = (lines) => `<span class="ooc-note">${lines.map((x) => escText(x.trim())).filter(Boolean).join('<br>')}</span>`;
export function tildeNotes(text) {
  const src = String(text || '');
  if (!src.includes('~~~')) return src;
  const lines = src.split('\n');
  const out = [];
  let fence = null;
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i];
    const f = /^[ \t]{0,3}(`{3,}|~{3,})(.*)$/.exec(l);
    if (fence) {
      out.push(l);
      if (f && f[1][0] === fence[0] && f[1].length >= fence.length && !f[2].trim()) fence = null;
      continue;
    }
    if (f && f[1][0] === '~') {
      const same = /^(.*?\S)\s*~{3,}\s*$/.exec(f[2]);
      if (same && same[1].replace(/~/g, '').trim()) {
        out.push(noteSpan([same[1]]));
        continue;
      }
      if (/^\s*[[(]/.test(f[2])) {
        let j = i + 1;
        while (j < lines.length && !/~{3,}\s*$/.test(lines[j])) j++;
        if (j < lines.length) {
          out.push(noteSpan([f[2], ...lines.slice(i + 1, j), lines[j].replace(/~{3,}\s*$/, '')]));
          i = j;
          continue;
        }
      }
    }
    if (f && !(f[1][0] === '`' && f[2].includes('`'))) fence = f[1];
    out.push(l);
  }
  return out.join('\n');
}

/** Markdown → HTML before sanitizing (what renderMarkdown gives DOMPurify). */
export function markdownHtml(text) {
  return marked.parse(protectTableMath(escapeStrayTags(tildeNotes(text || ''))));
}

const ALIASES = { js: 'javascript', ts: 'typescript', py: 'python', sh: 'bash', shell: 'bash', zsh: 'bash', yml: 'yaml', md: 'markdown', html: 'xml', htm: 'xml', svg: 'xml', vue: 'xml', jsonc: 'json', kt: 'kotlin', rs: 'rust', rb: 'ruby', cs: 'csharp', 'c++': 'cpp' };

export function isPreviewable(lang, code) {
  const l = (lang || '').toLowerCase();
  if (l === 'html' || l === 'htm' || l === 'svg') return true;
  if (!l || l === 'xml') return /^\s*(<!doctype html|<html[\s>]|<svg[\s>])/i.test(code);
  return false;
}

// Injected into previews: stop form submits and link clicks from navigating the
// frame (they would load the app itself inside the preview). Page JS still runs;
// external links are handed to the app to open in the system browser.
const PREVIEW_GUARD = `<script>(function(){
addEventListener('submit',function(e){e.preventDefault();},false);
addEventListener('click',function(e){var a=e.target.closest&&e.target.closest('a[href]');if(!a)return;var h=a.getAttribute('href')||'';
if(h.charAt(0)==='#'){e.preventDefault();var t=h.length>1&&document.getElementById(decodeURIComponent(h.slice(1)));if(t)t.scrollIntoView({behavior:'smooth'});return;}
if(/^javascript:/i.test(h))return;e.preventDefault();if(/^(https?:|mailto:|tel:)/i.test(h))parent.postMessage({ocmOpen:a.href},'*');},false);
window.open=function(u){if(u&&/^(https?:|mailto:|tel:)/i.test(String(u)))parent.postMessage({ocmOpen:String(u)},'*');return null;};
})();<\/script>`;

function withGuard(doc) {
  const guard = PREVIEW_GUARD + POINT_SCRIPT;
  if (/<head[^>]*>/i.test(doc)) return doc.replace(/<head[^>]*>/i, (m) => m + guard);
  if (/<html[^>]*>/i.test(doc)) return doc.replace(/<html[^>]*>/i, (m) => m + '<head>' + guard + '</head>');
  return guard + doc;
}

/** Turn previewable code into a full HTML document for the sandboxed iframe. */
export function previewDoc(lang, code) {
  return withGuard(previewDocRaw(lang, code));
}

function previewDocRaw(lang, code) {
  if (/^\s*<svg[\s>]/i.test(code) || (lang || '').toLowerCase() === 'svg')
    return `<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1"><style>html,body{margin:0;height:100%;display:grid;place-items:center;background:#fff}svg{max-width:100%;max-height:100%}</style>${code}`;
  if (/<html[\s>]|<!doctype/i.test(code)) {
    // add a mobile viewport if the page doesn't have one
    return /name=["']?viewport/i.test(code) ? code : code.replace(/<head[^>]*>/i, (m) => `${m}<meta name="viewport" content="width=device-width,initial-scale=1">`);
  }
  return `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"></head><body>${code}</body></html>`;
}

// A reply's code box was coloured when it closed, on every update until its paragraph was finished, and once more at
// the end of the reply: the same text in the same language gives the same colours.
const codeSeen = lastUsed(60, 4e6);
/** → { html, name: the language }, null when it stays plain */
export function colouredCode(text, lang, allowAuto) {
  const name = ALIASES[lang] || lang;
  const auto = !lang && allowAuto && text.length < 6000;
  if (!auto && !(name && hljs.getLanguage(name))) return null;
  const key = `${auto ? '' : name}\n${text}`;
  let c = codeSeen.get(key);
  if (c !== undefined) return c;
  if (auto) {
    const r = hljs.highlightAuto(text);
    c = r.relevance >= 5 ? { html: r.value, name: r.language } : null;
  } else c = { html: hljs.highlight(text, { language: name, ignoreIllegals: true }).value, name };
  codeSeen.set(key, c);
  return c;
}

function highlight(codeEl, lang, allowAuto) {
  try {
    const c = colouredCode(codeEl.textContent, lang, allowAuto);
    if (!c) return '';
    codeEl.innerHTML = c.html;
    codeEl.classList.add('hljs');
    return c.name;
  } catch {
    return ''; // leave plain
  }
}

// ---------- HTML-styled text (character cards often have a designed description / greeting) ----------
const RISKY_STYLE = /position\s*:\s*(fixed|sticky)|expression\s*\(|behavior\s*:|-moz-binding|image-set\s*\(|url\(\s*['"]?(?!data:image\/)/i;
DOMPurify.addHook?.('afterSanitizeAttributes', (node) => {
  const st = plainCss(node.getAttribute?.('style') || '');
  if (st && RISKY_STYLE.test(st)) node.setAttribute('style', st.split(';').filter((d) => !RISKY_STYLE.test(d)).join(';'));
});
let ours = false; // only a reply's ids: mermaid cleans its drawings with the same DOMPurify
DOMPurify.addHook?.('uponSanitizeAttribute', (_node, a) => {
  if (ours) a.attrValue = ownIds(a.attrName, a.attrValue);
});
// What a reply never has (decision 605): a <style> outside a designed card is about the whole app (`body{display:none}`
// blanked it while a reply was still arriving), and a <form> can put another site in the app's place – Android does not
// ask the app about a page opened by POST. No <button> either: the ones in a reply are the app's own.
const NEVER = ['form', 'button', 'textarea', 'select', 'iframe', 'object', 'embed', 'link', 'meta', 'base', 'style'];
function clean(html, config) {
  ours = true;
  try {
    return DOMPurify.sanitize(html, config);
  } finally {
    ours = false;
  }
}

let richN = 0;
function richHtml(text) {
  const id = 'rich' + ++richN;
  const css = [];
  const body = String(text).replace(/<style\b[^>]*>([\s\S]*?)(?:<\/style>|$)/gi, (_, c) => (css.push(c), ''));
  const inner = clean(body, { FORBID_TAGS: [...NEVER, 'input'], ADD_ATTR: ['align', 'valign', 'color', 'face', 'size', 'bgcolor', 'border', 'cellpadding', 'cellspacing', 'width', 'height'] });
  const style = css.length ? `<style>${scopeCss(css.join('\n'), `[data-rich="${id}"]`).replace(/</g, '\\3c ')}</style>` : '';
  return `<div class="rich-html" data-rich="${id}">${style}${inner}</div>`;
}
/** A reply's text → safe HTML, not yet drawn: code boxes and the rest are made of it by renderMarkdown. */
export const replyHtml = (text) => (isRichHtml(text) ? richHtml(cardPicHtml(text)) : clean(cardPicHtml(markdownHtml(text)), { FORBID_TAGS: NEVER }));

/**
 * "Pictures from the web: loaded when tapped" (decision 413): a button in the place of everything that would ask
 * another site – loading one tells that site your address. Here, for every text the app draws, while it is written too
 * (decision 605). An address you tapped stays loaded: a reply being written is drawn anew all the time.
 */
const tapped = new Set();
export const tappedPics = () => tapped.size;
function holdWebPics(root) {
  const at = (el, ...names) => webAddresses(names.map((n) => el.getAttribute(n)), location.href);
  for (const el of root.querySelectorAll('*')) {
    if (!root.contains(el)) continue; // went with the one around it
    if (/^(img|picture|video|audio)$/.test(el.localName)) {
      const from = [el, ...el.querySelectorAll('img, source, track')].flatMap((x) => at(x, 'src', 'srcset', 'poster'));
      if (!from.length || from.every((u) => tapped.has(u))) continue;
      const what = el.localName === 'video' ? 'video' : el.localName === 'audio' ? 'sound' : 'picture';
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'ghost-btn small web-pic-load';
      b.textContent = `🖼 Load ${what} from ${[...new Set(from.map((u) => new URL(u).hostname))].join(', ')}`;
      b.title = el.getAttribute('alt') || from[0];
      b.dataset.webPic = el.outerHTML;
      b.dataset.webFrom = JSON.stringify(from);
      el.replaceWith(b);
      continue;
    }
    // no place for a button: a table's background, a picture inside a drawing, a drawing's filter
    const svg = /svg$/.test(el.namespaceURI);
    for (const a of [...el.attributes]) {
      const loads = a.localName === 'background' || (a.localName === 'href' && !/^(a|area)$/.test(el.localName));
      if (loads ? webAddress(a.value, location.href) : svg && /url\(\s*(?!['"]?(#|data:))/i.test(a.value)) el.removeAttributeNode(a);
    }
  }
}
/** The tap on such a button (app/render.js). */
export function loadWebPic(b) {
  for (const u of JSON.parse(b.dataset.webFrom)) tapped.add(u);
  const t = document.createElement('template');
  t.innerHTML = b.dataset.webPic;
  b.replaceWith(t.content);
}
/** HTML drawn before you tapped (the finished part of a reply being written): what you loaded shows, not its button. */
export function showTapped(root) {
  for (const b of root.querySelectorAll('.web-pic-load[data-web-pic]')) if (JSON.parse(b.dataset.webFrom).every((u) => tapped.has(u))) loadWebPic(b);
}

const LANG_LABEL = { xml: 'html', javascript: 'js', typescript: 'ts', python: 'python', bash: 'bash', plaintext: 'text' };

/**
 * opts.highlight: syntax highlighting on/off
 * opts.streaming: true while the reply is still arriving (skips expensive auto-detect)
 * opts.collapseLines: collapse code boxes longer than this many lines (0 = never)
 * opts.wrap: wrap long lines in code boxes by default
 * opts.webPics: 'tap' = pictures from the web wait for a tap
 */
export function renderMarkdown(text, opts = {}) {
  // built in a <template>: in the page itself an <img> starts loading at once, even in a <div> that is never shown
  // (decision 605)
  const t = document.createElement('template');
  t.innerHTML = '<div></div>';
  const div = t.content.firstChild;
  div.innerHTML = replyHtml(text);
  if (opts.webPics === 'tap') holdWebPics(div);
  // the only fields a reply has are the boxes of a task list
  div.querySelectorAll('input:not([type="checkbox"])').forEach((x) => x.remove());
  // the code box still being written is left uncoloured until its closing ``` arrives: colouring it again on every
  // frame was a large part of a streaming redraw (decision 239)
  const pres = div.querySelectorAll('pre');
  const open = opts.streaming && ((tildeNotes(text || '')).match(/^\s*(```|~~~)/gm) || []).length % 2 === 1 ? pres[pres.length - 1] : null;
  pres.forEach((pre) => {
    const code = pre.querySelector('code') || pre;
    const lang = ((code.className.match(/language-([\w+#-]+)/) || [])[1] || '').toLowerCase();
    const raw = code.textContent;
    let shown = lang;
    if (opts.highlight !== false && pre !== open) {
      const detected = highlight(code, lang, !opts.streaming);
      if (!shown && detected) shown = LANG_LABEL[detected] || detected;
    }
    const wrap = document.createElement('div');
    wrap.className = 'code-wrap';
    const bar = document.createElement('div');
    bar.className = 'code-bar';
    const label = document.createElement('span');
    label.className = 'code-lang';
    label.textContent = shown || 'code';
    bar.append(label);
    const btns = document.createElement('span');
    btns.className = 'code-btns';
    const lines = raw.replace(/\n$/, '').split('\n').length;
    if (['mermaid', 'map', 'chart', 'cards'].includes(lang)) {
      // drawn as a diagram (a map, a chart, cards) by hydrateRich() once the reply is complete
      const tb = document.createElement('button');
      tb.className = 'code-btn';
      tb.dataset.diagramToggle = '1';
      tb.textContent = '</> Code';
      btns.append(tb);
    }
    const wb = document.createElement('button');
    wb.className = 'code-btn';
    wb.dataset.wrap = '1';
    wb.textContent = opts.wrap ? '⇥ No wrap' : '↩ Wrap';
    btns.append(wb);
    if (isPreviewable(lang, raw)) {
      const pv = document.createElement('button');
      pv.className = 'code-btn preview';
      pv.dataset.preview = lang || 'html';
      pv.textContent = '▶ Preview';
      btns.append(pv);
    }
    const cp = document.createElement('button');
    cp.className = 'code-btn';
    cp.dataset.copy = '1';
    cp.textContent = 'Copy';
    btns.append(cp);
    bar.append(btns);
    pre.replaceWith(wrap);
    wrap.append(bar, pre);
    if (lang && !opts.streaming) wrap.dataset.lang = lang; // a mod may draw it (decision 583)
    if (lang === 'mermaid') wrap.dataset.mermaid = '1';
    if (lang === 'map') wrap.dataset.map = '1';
    if (opts.wrap) wrap.classList.add('wrapped');
    const limit = opts.collapseLines || 0;
    if (limit && lines > limit + 3) {
      wrap.classList.add('collapsible');
      wrap.style.setProperty('--collapse-lines', limit);
      const more = document.createElement('button');
      more.className = 'code-more';
      more.dataset.expand = '1';
      more.dataset.lines = lines;
      more.textContent = `Show all ${lines} lines ▾`;
      wrap.append(more);
    }
  });
  div.querySelectorAll('a').forEach((a) => {
    a.target = '_blank';
    a.rel = 'noopener noreferrer';
  });
  if (opts.rp) colorDialogue(div);
  return div.innerHTML;
}

// Roleplay: wrap "dialogue" in <span class="rp-q"> (actions are *italics* → <em>, styled by CSS). A quote is found
// across the whole paragraph, not one text node at a time: "I *told* you" has an <em> in the middle, and was left
// uncoloured (white) – each piece of it is wrapped now, the emphasis keeps its italics in the dialogue colour.
const QUOTE_RX = /("[^"\n]{1,1200}"|“[^”\n]{1,1200}”|«[^»\n]{1,1200}»)/g;
const BLOCK = 'p, li, td, th, h1, h2, h3, h4, h5, h6, blockquote, dd, dt, div';
function colorDialogue(root) {
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
    // not inside a card's <style> (decision 419): a quote there is CSS – [data-rich="…"] – and a span in it broke the
    // whole style block, so a designed card lost its colours in a roleplay
    acceptNode: (n) => (n.parentElement.closest('pre, code, .code-wrap, .math, a, style, script') ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT),
  });
  // the text nodes of each paragraph, in order
  const groups = new Map();
  while (walker.nextNode()) {
    const n = walker.currentNode;
    const block = n.parentElement.closest(BLOCK) || root;
    if (!groups.has(block)) groups.set(block, []);
    groups.get(block).push(n);
  }
  for (const nodes of groups.values()) {
    const text = nodes.map((n) => n.nodeValue).join('');
    if (!/["“«]/.test(text)) continue;
    const ranges = [...text.matchAll(QUOTE_RX)].map((m) => [m.index, m.index + m[0].length]);
    if (!ranges.length) continue;
    let at = 0;
    for (const n of nodes) {
      const start = at;
      const end = at + n.nodeValue.length;
      at = end;
      const cuts = ranges.filter(([a, b]) => a < end && b > start).map(([a, b]) => [Math.max(a, start) - start, Math.min(b, end) - start]);
      if (!cuts.length) continue;
      const v = n.nodeValue;
      const frag = document.createDocumentFragment();
      let pos = 0;
      for (const [a, b] of cuts) {
        if (a > pos) frag.append(document.createTextNode(v.slice(pos, a)));
        const sp = document.createElement('span');
        sp.className = 'rp-q';
        sp.textContent = v.slice(a, b);
        frag.append(sp);
        pos = b;
      }
      if (pos < v.length) frag.append(document.createTextNode(v.slice(pos)));
      n.replaceWith(frag);
    }
  }
}

const ERROR_LINE =
  /^\s*(\S+\.\w+:\d+(:\d+)?:\s*(fatal )?(error|warning)\b|Traceback \(most recent call last\)|Exception in thread "|error(\[E\d+\])?: |error TS\d+:|\S+\.\w+\(\d+,\d+\): error|[A-Z][A-Za-z]*(Error|Exception): |at [\w$.<>]+\([\w$.]*:\d+(:\d+)?\)\s*$|Segmentation fault|thread '[^']*' panicked at )/;

/** Heuristic: does unfenced user text look like a code paste? */
export function looksLikeCode(text) {
  if (!text || text.includes('```')) return false;
  const lines = text.split('\n').filter((l) => l.trim());
  // a pasted compiler or runtime error is fenced even when it is one or two lines (decision 275)
  if (lines.some((l) => ERROR_LINE.test(l))) return true;
  if (lines.length < 3) return false;
  let score = 0;
  for (const l of lines) {
    if (/[;{}]\s*$|^\s*[}\])]|=>|^\s*(\/\/|#include|import |from \S+ import|def |class |function |const |let |var |public |private |return |if \(|for \(|<\/?[a-z][\w-]*[\s>])/.test(l)) score++;
    else if (/^\s{2,}\S/.test(l)) score += 0.5;
  }
  return score / lines.length >= 0.5;
}

/** User messages: render Markdown, auto-wrapping pasted code in a code box. */
export function renderUserText(text, opts) {
  if (looksLikeCode(text)) return renderMarkdown('```\n' + text + '\n```', opts);
  return renderMarkdown(plainFences(text), opts); // ``` where you put it, also behind a word (decision 623)
}


// ---------- lazy rendering of math (KaTeX) and diagrams (Mermaid) ----------
let katexP, mermaidP;
let katex = null; // once it is loaded
const texSeen = lastUsed(1000, 4e6);
const texKey = (tex, block) => (block ? 'b' : 'i') + tex;
function texHtml(tex, block) {
  const keep = tex != null && keepMath(); // HTML in a reply can have the class without a formula
  const seen = keep && texSeen.get(texKey(tex, block));
  if (seen) return seen.html;
  const html = katex.renderToString(tex, { displayMode: block, throwOnError: false, strict: 'ignore' });
  if (keep) texSeen.set(texKey(tex, block), { html });
  return html;
}
// a formula as renderMarkdown gives it (mathEl, after the sanitizer). In the HTML's text a < is always written &lt;, and
// in an attribute a " is &quot;, so this finds elements only.
const MATH_RX = /<(span|div) class="math( math-block)?" data-tex="([^"]*)">[^<]*<\/\1>/g;
const ENTITY = { '&amp;': '&', '&quot;': '"', '&lt;': '<', '&gt;': '>', '&nbsp;': '\u00a0' };
/**
 * renderMarkdown's HTML with its formulas drawn, as hydrateRich leaves them. A reply being written is built anew on
 * every update, and without this each formula in its last paragraph went back to its TeX and was drawn again.
 * The ones drawn before are put in, and up to `fresh` new ones; the rest wait for hydrateRich, so that opening a chat
 * full of formulas shows its text first. Only for a box that hydrateRich goes over (core.js), and not for a previewed
 * .md file: that has no KaTeX styles.
 */
export function drawnMath(html, fresh = 0) {
  if (!katex || !html.includes(' data-tex="') || !keepMath()) return html;
  return html.replace(MATH_RX, (whole, tag, block, attr) => {
    const tex = attr.replace(/&(?:amp|quot|lt|gt|nbsp);/g, (e) => ENTITY[e]);
    if (!texSeen.get(texKey(tex, !!block)) && fresh-- <= 0) return whole;
    try {
      return `<${tag} class="math${block || ''}" data-tex="${attr}" data-done="1">${texHtml(tex, !!block)}</${tag}>`;
    } catch {
      return whole; // hydrateRich leaves its TeX
    }
  });
}
const svgCache = new Map();
let mermaidN = 0;
export const darkMode = () => {
  const t = document.documentElement.dataset.theme;
  return t ? t !== 'light' : matchMedia('(prefers-color-scheme: dark)').matches;
};

/**
 * Other fenced blocks the app draws itself: richBlocks.map(wrap, text) is set by app/map-ui.js (it needs the chat's files),
 * richBlocks.own[language](wrap, text) by app/chart-ui.js and app/flashcards-ui.js (decision 616).
 */
export const richBlocks = { own: {} };

export async function hydrateRich(root) {
  // pictures kept from a character's texts (decision 430): richBlocks.cardPic(hash) → data URL, set by app/render.js
  if (richBlocks.cardPic) {
    for (const img of root.querySelectorAll('img[data-card-pic]:not([data-done])')) {
      img.dataset.done = '1';
      Promise.resolve(richBlocks.cardPic(img.dataset.cardPic))
        .then((url) => {
          if (url) img.src = url;
          else img.replaceWith(Object.assign(document.createElement('span'), { className: 'card-pic-missing', textContent: `🖼 ${img.alt || 'picture'} (no longer on this phone)` }));
        })
        .catch(() => {});
    }
  }
  if (richBlocks.map) {
    for (const w of root.querySelectorAll('.code-wrap[data-map]:not([data-done])')) {
      if (w.closest('.streaming-msg')) continue;
      w.dataset.done = '1';
      // never in the way of the message itself: a map that fails leaves its code box and a note
      Promise.resolve()
        .then(() => richBlocks.map(w, w.querySelector('pre')?.textContent || ''))
        .catch((e) => console.warn('map block failed', e));
    }
  }
  richBlocks.mods?.(root); // decision 583: app/modparts-ui.js
  // after the mods: one you installed for the same kind of block draws it instead
  for (const w of root.querySelectorAll('.code-wrap[data-lang]:not([data-done])')) {
    const draw = Object.hasOwn(richBlocks.own, w.dataset.lang) && !w.closest('.streaming-msg') ? richBlocks.own[w.dataset.lang] : null;
    if (!draw) continue;
    w.dataset.done = '1';
    try {
      draw(w, w.querySelector('pre')?.textContent || '');
    } catch (e) {
      console.warn(`${w.dataset.lang} block failed`, e); // its code box stays
    }
  }
  const maths = root.querySelectorAll('.math:not([data-done])');
  if (maths.length) {
    katexP ||= Promise.all([import('katex'), import('katex/dist/katex.min.css')]).then(([k]) => k.default);
    katex = await katexP;
    for (const m of maths) {
      if (m.dataset.done) continue;
      m.dataset.done = '1';
      try {
        m.innerHTML = texHtml(m.dataset.tex, m.classList.contains('math-block'));
      } catch {
        /* leave the TeX source */
      }
    }
  }
  const diagrams = [...root.querySelectorAll('.code-wrap[data-mermaid]:not([data-done])')].filter((w) => !w.closest('.streaming-msg'));
  if (diagrams.length) {
    mermaidP ||= import('mermaid').then((m) => m.default);
    const mermaid = await mermaidP;
    const theme = darkMode() ? 'dark' : 'default';
    mermaid.initialize({ startOnLoad: false, securityLevel: 'strict', theme, fontFamily: '-apple-system, BlinkMacSystemFont, Segoe UI, Roboto, sans-serif', flowchart: { useMaxWidth: true } });
    for (const w of diagrams) {
      if (w.dataset.done) continue;
      w.dataset.done = '1';
      const code = w.querySelector('pre').textContent;
      const key = theme + '\n' + code;
      try {
        let svg = svgCache.get(key);
        if (!svg) {
          svg = (await mermaid.render('mmd' + ++mermaidN, code)).svg;
          svgCache.set(key, svg);
        }
        const d = document.createElement('div');
        d.className = 'mermaid-diagram';
        d.innerHTML = svg;
        w.insertBefore(d, w.querySelector('pre'));
        w.classList.add('diagram');
      } catch (e) {
        const n = document.createElement('div');
        n.className = 'mermaid-error';
        n.textContent = 'Could not draw this diagram: ' + String(e.message || e).split('\n')[0].slice(0, 160);
        w.append(n);
        document.querySelectorAll('[id^="dmmd"]').forEach((x) => x.remove()); // mermaid leaves error nodes behind
      }
    }
  }
}
