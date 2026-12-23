// Pure helpers for HTML-styled text (character-card descriptions and greetings): detection and CSS scoping.

/** Text that is really a designed HTML page (divs, tables, <style>…), not Markdown with the odd tag. */
export function isRichHtml(text) {
  const s = String(text || '').trim();
  if (!s) return false;
  // markdown that only MENTIONS a tag – `<style>` in inline code, an html example in a fence – is markdown:
  // treating it as html collapsed the reply into one paragraph and the style block swallowed the rest of it
  const bare = s
    .replace(/(^|\n)[ \t]*(`{3,}|~{3,})[\s\S]*?(\n[ \t]*\2[`~]*[ \t]*(?=\n|$)|$)/g, '$1')
    .replace(/(`+)(?!`)[\s\S]*?[^`]\1(?!`)/g, '');
  if (/<style\b[^>]*>[\s\S]*?<\/style>/i.test(bare)) return true;
  return /^<[a-z]/i.test(bare.trim()) && /<(div|table|center|section|article|font|h[1-6]|p)\b[^>]*>/i.test(bare);
}

/**
 * A designed card page wrapped whole in an html code fence (```html … ```, as some creators write their notes – the
 * fence is how it was pasted, not code to show): the HTML inside, to be shown as the page it is (decision 419).
 * Anything else – a fence with more text around it, a fence of real code – is given back as it is.
 */
export function unfenceHtml(text) {
  const s = String(text || '').trim();
  const m = /^(`{3,}|~{3,})[ \t]*html\b[ \t]*\n?([\s\S]*?)(?:\n[ \t]*\1[`~]*|\1[`~]*)?\s*$/i.exec(s);
  if (!m) return text;
  const inner = m[2].trim();
  // a closing fence in the middle: more than one block, or text after it – not a page wrapped whole
  if (new RegExp(`(^|\\n)[ \\t]*${m[1][0] === '`' ? '`{3,}' : '~{3,}'}`).test(inner)) return text;
  return isRichHtml(inner) ? inner : text;
}

/**
 * The ids in a reply are its own (decision 605). `$('#mi-perms')` finds the first element with that id, and the chat
 * comes before the sheets: a reply with <ul id="mi-perms"> was given the install screen's list of permissions, and one
 * with <textarea id="input"> took the message box's place. An id, and everything that points at one (a link, a label, a
 * gradient, "#x" in a card's <style>), gets a prefix – not dropped, or cards styled by id would lose their look.
 */
const OWN = 'in-reply-';
const ID_LISTS = new Set(['id', 'name', 'for', 'list', 'headers', 'popovertarget', 'commandfor', 'aria-labelledby', 'aria-describedby', 'aria-controls', 'aria-owns', 'aria-activedescendant', 'aria-details', 'aria-flowto', 'aria-errormessage']);
export function ownIds(attr, value) {
  const v = String(value ?? '');
  if (ID_LISTS.has(attr)) return v.replace(/\S+/g, (x) => OWN + x);
  if (/^(xlink:)?href$|^usemap$/.test(attr)) return v.replace(/^\s*#(?=.)/, '#' + OWN);
  return v.replace(/url\(\s*(['"]?)#/gi, `url($1#${OWN}`);
}

/** CSS with its comments gone and its letters written plainly: `\75rl(…)` and `position:/**\/fixed` mean the same to the browser. */
export const plainCss = (css) =>
  String(css)
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/\\(?:([0-9a-f]{1,6})\s?|([g-z-]))/gi, (all, hex, ch) => {
      const c = ch || (parseInt(hex, 16) < 128 ? String.fromCharCode(parseInt(hex, 16)) : '');
      return /[a-z-]/i.test(c) ? c : all;
    });

/** Remove @media/@keyframes/@font-face/@supports blocks (brace-aware) – only plain rules are kept. */
function stripAtBlocks(css) {
  let out = '';
  let i = 0;
  while (i < css.length) {
    const at = css.indexOf('@', i);
    if (at < 0) {
      out += css.slice(i);
      break;
    }
    out += css.slice(i, at);
    const open = css.indexOf('{', at);
    // a statement (@import url(…); @charset …;) ends at its ";": it has no block, and taking the next "{" as its own
    // dropped the first real rule after it (decision 419)
    const semi = css.indexOf(';', at);
    if (semi >= 0 && (open < 0 || semi < open)) {
      i = semi + 1;
      continue;
    }
    if (open < 0) break;
    let depth = 1;
    let j = open + 1;
    while (j < css.length && depth) depth += css[j] === '{' ? 1 : css[j] === '}' ? -1 : 0, j++;
    i = j;
  }
  return out;
}
const ownSel = (sel) => sel.replace(/#(?=[\w\\\u0080-\uffff-])/g, '#' + OWN).replace(/(\[\s*(?:id|name|for)\s*[~|^]?=\s*["']?)/gi, '$1' + OWN);
/** A card's <style> block, limited to the card's own text: selectors are prefixed with its wrapper, nothing external. */
export function scopeCss(css, scope) {
  let c = stripAtBlocks(plainCss(css));
  c = c.replace(/url\(\s*(['"]?)(?!data:image\/)[^)]*\)/gi, 'none').replace(/image-set\s*\(/gi, 'none(').replace(/expression\s*\([^)]*\)|behavior\s*:[^;}]*|-moz-binding\s*:[^;}]*/gi, '');
  c = c.replace(/position\s*:\s*(fixed|sticky)/gi, 'position:relative');
  return c.replace(/(^|\})\s*([^{}]+)\{/g, (m, a, sel) => `${a}${ownSel(sel).split(',').map((s) => `${scope} ${s.trim().replace(/^(html|body|:root)\b\s*/i, '')}`.trim()).join(',')}{`);
}
