// ``` in what you write yourself (decision 623). Markdown takes ``` as a code box only at the start of a line, and the rest
// of that line as the language: "hello ```" + a line of code began the box at its END, and the words behind the ``` were
// gone ("```some text here"). People put ``` around words wherever those stand. So here every pair of ``` is a box of its
// own, and what stands before and after it stays text. Used by the message box (what is tinted while you type) and by
// your messages as they are drawn; the text itself is kept and sent as you typed it. Pure.

/** Languages known by name: "```js" + code is JavaScript, "```hello" + a line is not a language called hello. */
const LANGS = new Set(
  'ada asm awk bash bat batch c c# c++ cards cc chart clj cljs clojure cmake cmd cobol coffee conf console cpp cs csharp css csv cuda cxx cypher d dart diff docker dockerfile elixir elm env erl erlang ex f# fish fortran fs fsharp gd gdscript glsl go golang gql gradle graphql groovy h haskell hcl hlsl hpp hs html http ini java javascript jl js json json5 jsonc jsonl jsx julia kotlin kt kts latex less lisp log lua makefile map markdown mathml md mermaid mjs nginx nim nix objc objective-c ocaml pascal patch perl php pl plaintext powershell prisma prolog properties proto protobuf ps1 pwsh py python python3 qml r rb regex rs rst ruby rust sass scala scheme scss sh shell sol solidity sql svelte svg swift systemverilog tcl terraform tex text tf toml ts tsx txt typescript v vb verilog vhdl vim vue wasm wgsl xml yaml yml zig zsh'.split(' '),
);
const isLang = (w) => LANGS.has(w.toLowerCase());

/** What may stand before a ``` that is still at the start of its line: spaces, a quote's >, a list's bullet. */
const LEAD = /^[ \t>]*(?:(?:[-*+]|\d{1,3}[.)])[ \t]+)*$/;

/**
 * → [{ from, to, lang, bodyStart, bodyEnd, closed, plain }]: every code box in the text. from…to is all of it with its
 * ```; plain: it is written as Markdown wants it (or stands in a quote or list), so it needs no help.
 */
export function fenceBlocks(text) {
  const s = String(text ?? '');
  const out = [];
  const run = /`+/g;
  let m;
  while ((m = run.exec(s))) {
    const p = m.index;
    const n = m[0].length;
    const after = p + n;
    if (n < 3) {
      // `code` in the line: whatever is inside it opens nothing
      const same = new RegExp('(?<!`)`{' + n + '}(?!`)', 'g');
      same.lastIndex = after;
      const e = same.exec(s);
      if (e && !/\n[ \t]*\n/.test(s.slice(after, e.index))) run.lastIndex = e.index + n;
      continue;
    }
    const lineStart = s.lastIndexOf('\n', p - 1) + 1;
    const eol = s.indexOf('\n', p) < 0 ? s.length : s.indexOf('\n', p);
    const first = s.slice(after, eol);
    const word = first.trim();
    const atStart = LEAD.test(s.slice(lineStart, p));
    const held = atStart && /\S/.test(s.slice(lineStart, p)); // in a quote or a list: left as it is
    const nl = eol < s.length;
    const add = (b) => {
      out.push({ from: p, ...b });
      run.lastIndex = Math.max(b.to, after);
    };
    if (atStart && !first.includes('`') && (nl || !word)) {
      const close = new RegExp('^[ \\t>]*`{' + n + ',}[ \\t]*$', 'gm');
      close.lastIndex = eol + 1;
      const e = nl ? close.exec(s) : null;
      if (e && (!/\s/.test(word) || held)) {
        add({ to: e.index + e[0].length, lang: word, bodyStart: eol + 1, bodyEnd: Math.max(eol + 1, e.index - 1), closed: true, plain: true });
        continue;
      }
    }
    // the next ``` ends it, wherever that stands
    const end = new RegExp('`{' + n + ',}', 'g');
    end.lastIndex = after;
    const e = end.exec(s);
    const hasLang = nl && (isLang(word) || (atStart && !e && !/\s/.test(word)));
    if (!e && !atStart && !(nl && (!word || isLang(word)))) continue; // "what does ``` do?"
    const bodyStart = hasLang || (nl && !word) ? eol + 1 : after;
    const lang = hasLang ? word : '';
    if (!e) add({ to: s.length, lang, bodyStart, bodyEnd: s.length, closed: false, plain: atStart && bodyStart !== after });
    else if (s.slice(after, e.index).trim()) add({ to: e.index + e[0].length, lang, bodyStart: Math.min(bodyStart, e.index), bodyEnd: e.index, closed: true, plain: held });
    else run.lastIndex = e.index + e[0].length;
  }
  return out;
}

/** Your message as Markdown reads it the way you meant it: each box on lines of its own. Text without ``` is not touched. */
export function plainFences(text) {
  const s = String(text ?? '');
  if (!s.includes('```')) return s;
  let out = '';
  let at = 0;
  for (const b of fenceBlocks(s)) {
    if (b.plain) continue;
    const ticks = '`'.repeat(/^`+/.exec(s.slice(b.from))[0].length);
    out += s.slice(at, b.from).replace(/[ \t]+$/, '');
    if (out && !out.endsWith('\n')) out += '\n';
    out += `${ticks}${b.lang}\n${s.slice(b.bodyStart, b.bodyEnd).replace(/^[ \t]*\n|\s+$/g, '')}\n${ticks}`;
    at = b.to;
    const rest = /^[ \t]*/.exec(s.slice(at))[0].length;
    if (at + rest < s.length && s[at + rest] !== '\n') {
      out += '\n';
      at += rest;
    }
  }
  return out + s.slice(at);
}
