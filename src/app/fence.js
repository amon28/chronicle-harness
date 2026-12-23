// ``` in the message box. Typing it (with a language, if you like) and Enter opens a code box on lines of its own, with its
// closing ``` and a free line below. The box is a tint behind just those lines: until decision 623 the whole field turned
// dark and monospace while the caret was inside, so the words before the ``` seemed to be in the box as well. A textarea
// draws all of its text alike, so the tint is a copy of the text, invisible, lying behind it.
import { fenceBlocks } from '../userfence.js';

/** → the new text and caret when Enter is pressed right behind an opening ``` (or ```js), else null. Pure, for tests. */
export function openFence(text, caret) {
  const start = text.lastIndexOf('\n', caret - 1) + 1;
  const m = /^(.*?)(`{3,})([\w+#.-]*)$/.exec(text.slice(start, caret));
  if (!m || m[1].includes('```') || /^\s*(>|[-*+]\s|\d+[.)]\s)[\s>]*$/.test(m[1])) return null;
  const from = start + m[1].length;
  if (fenceBlocks(text.slice(0, from)).some((b) => !b.closed)) return null; // it closes a box
  // on a line of its own: the words before it stay where they are
  const before = m[1].trim() ? text.slice(0, from).replace(/[ \t]+$/, '') + '\n' : text.slice(0, from);
  const head = before + m[2] + m[3] + '\n';
  const rest = text.slice(caret);
  const sameLine = rest.split('\n')[0];
  // already closed, on this line or right below: only the line for the code
  if (sameLine.includes('```') || /^\n```\s*(\n|$)/.test(rest)) return { text: head + rest, caret: head.length };
  // put in front of words that are there already: they go into the box, up to the next empty line
  const inside = sameLine.trim() ? /^(?:(?!\n[ \t]*(?:\n|$|`{3}))[\s\S])*/.exec(rest)[0] : '';
  return { text: `${head}${inside.trimStart()}\n${m[2]}\n${rest.slice(inside.length).replace(/^[ \t]*\n/, '')}`, caret: head.length };
}

/** A code box around text[s…e], on lines of its own; nothing selected: an empty one. Pure. */
export function boxAround(text, s, e) {
  const before = text.slice(0, s).replace(/[ \t]+$/, '');
  const head = before + (before && !before.endsWith('\n') ? '\n' : '') + '```\n';
  const body = text.slice(s, e).replace(/^\s*\n|\s+$/g, '');
  return { text: `${head}${body}\n\`\`\`\n${text.slice(e).replace(/^[ \t]*\n?/, '')}`, caret: head.length + body.length };
}

/** Backspace in an empty box takes the box away. → new text and caret, or null. Pure. */
export function dropEmpty(text, caret) {
  const b = fenceBlocks(text).find((x) => x.closed && caret === x.bodyStart && !text.slice(x.bodyStart, x.bodyEnd).trim());
  return b ? { text: text.slice(0, b.from) + text.slice(b.to).replace(/^\n/, ''), caret: b.from } : null;
}

/** Is the caret inside a code box? → { lang, bodyStart, close } (close = index just after the closing ``` and its line's end, or -1 if unclosed). */
export function fenceAt(text, caret, blocks = fenceBlocks(text)) {
  const b = blocks.find((x) => caret > x.from && (!x.closed || caret < x.to));
  return b ? { lang: b.lang, bodyStart: b.bodyStart, close: b.closed ? b.to + (text[b.to] === '\n' ? 1 : 0) : -1 } : null;
}

export function setupFence(input, { onChange }) {
  const bar = document.getElementById('compose-preview');
  const tint = document.getElementById('input-tint');
  const label = document.createElement('span');
  label.className = 'cb-label';
  const doneBtn = document.createElement('button');
  doneBtn.type = 'button';
  doneBtn.textContent = 'Done';
  bar.append(label, doneBtn);
  doneBtn.addEventListener('mousedown', (e) => e.preventDefault()); // the keyboard stays up
  const put = (r) => {
    input.value = r.text;
    input.setSelectionRange(r.start ?? r.caret, r.caret);
    onChange?.();
    refresh();
  };
  doneBtn.onclick = () => {
    const f = fenceAt(input.value, input.selectionStart);
    if (!f) return;
    let v = input.value;
    if (f.close < 0) v = v.replace(/\n?$/, '\n') + '```\n';
    else if (v[f.close - 1] !== '\n') v = `${v.slice(0, f.close)}\n${v.slice(f.close).replace(/^[ \t]+/, '')}`;
    const at = f.close < 0 ? v.length : v[f.close - 1] === '\n' ? f.close : f.close + 1;
    input.focus();
    put({ text: v, caret: at });
  };

  // ---------- the tint ----------
  let drawn = '';
  const place = () => {
    if (tint.hidden) return;
    const s = getComputedStyle(input);
    Object.assign(tint.style, { top: `${input.offsetTop}px`, left: `${input.offsetLeft}px`, width: `${input.clientWidth}px`, height: `${input.clientHeight}px` });
    Object.assign(tint.firstChild.style, { font: s.font, letterSpacing: s.letterSpacing, padding: s.padding, transform: `translateY(${-input.scrollTop}px)` });
  };
  const draw = (v, blocks) => {
    if (v === drawn) return;
    drawn = v;
    tint.hidden = !blocks.length;
    const copy = document.createElement('div');
    let at = 0;
    for (const b of blocks) {
      const own = (b.from === 0 || v[b.from - 1] === '\n') && (b.to >= v.length || v[b.to] === '\n');
      const box = document.createElement('span');
      box.className = own ? 'tint-box' : 'tint-part';
      box.textContent = v.slice(b.from, b.to) + (own && v[b.to - 1] === '\n' ? '\u200b' : '');
      copy.append(v.slice(at, b.from), box);
      at = b.to + (own && v[b.to] === '\n' ? 1 : 0); // the box ends its line by itself
    }
    copy.append(v.slice(at) + '\u200b');
    tint.replaceChildren(copy);
    place();
  };
  input.addEventListener('scroll', place, { passive: true });
  if (typeof ResizeObserver !== 'undefined') new ResizeObserver(place).observe(input);

  // runs on every keystroke and caret move (decision 239): a draft without ``` is not scanned at all, and the keyboard's
  // settings (autocapitalize, spellcheck) are touched only when the caret goes into or out of a code box – setting
  // them on the focused box on every key can make the keyboard re-sync and letters appear late
  let was = null;
  let seen = '';
  let blocks = [];
  const refresh = () => {
    const v = input.value;
    if (v !== seen) {
      seen = v;
      blocks = v.includes('```') ? fenceBlocks(v) : [];
      draw(blocks.length ? v : '', blocks);
    }
    const f = blocks.length ? fenceAt(v, input.selectionStart ?? 0, blocks) : null;
    const key = f ? 'code:' + (f.lang || '') : '';
    if (key === was) return;
    was = key;
    bar.hidden = !f;
    place(); // the bar moves the field
    input.classList.toggle('in-code', !!f);
    if (f) label.textContent = `code${f.lang ? ' · ' + f.lang : ''}`;
    input.autocapitalize = f ? 'off' : 'sentences';
    input.spellcheck = !f;
  };
  input.addEventListener('beforeinput', (e) => {
    const [s, end] = [input.selectionStart, input.selectionEnd];
    let r = null;
    if (e.inputType === 'insertLineBreak' || e.inputType === 'insertParagraph') r = s === end ? openFence(input.value, s) : null;
    else if (e.inputType === 'deleteContentBackward') r = s === end && input.value.includes('```') ? dropEmpty(input.value, s) : null;
    // a backtick typed over selected words goes around them (three times: a code box) instead of replacing them
    else if (e.inputType === 'insertText' && s !== end && /^`+$/.test(e.data || '')) {
      const v = input.value;
      r = { text: v.slice(0, s) + e.data + v.slice(s, end) + e.data + v.slice(end), start: s + e.data.length, caret: end + e.data.length };
    }
    if (!r || !e.cancelable) return;
    e.preventDefault();
    put(r);
  });
  input.addEventListener('input', refresh);
  input.addEventListener('focus', refresh); // caret moves (taps, arrows) come as selectionchange
  document.addEventListener('selectionchange', () => {
    if (document.activeElement === input) refresh();
  });
  return {
    refresh,
    /** Enter belongs to the box: the caret is in one, or right behind a ``` that opens one. */
    takesEnter: () => input.value.includes('```') && (!!fenceAt(input.value, input.selectionStart) || !!openFence(input.value, input.selectionStart)),
    /** 📎 › Code box: around what is selected, else an empty one at the caret. */
    insert() {
      const r = boxAround(input.value, input.selectionStart, input.selectionEnd);
      input.focus();
      put(r);
    },
  };
}
