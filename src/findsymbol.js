// find_symbol (decision 615): where a name is defined, and where it is used – by the shape of the line, per language,
// with comments and strings left out. No language server: a name two classes share is found in both. Pure functions.

const LANG = { js: 'js', mjs: 'js', cjs: 'js', jsx: 'js', ts: 'js', mts: 'js', cts: 'js', tsx: 'js', vue: 'js', svelte: 'js', html: 'js', htm: 'js', py: 'py', pyi: 'py', java: 'jvm', kt: 'jvm', kts: 'jvm', c: 'c', h: 'c', cc: 'c', cpp: 'c', cxx: 'c', hpp: 'c', hh: 'c', hxx: 'c', inl: 'c', go: 'go', rs: 'rs' };
export const langOf = (path) => LANG[/\.([a-z]+)$/i.exec(String(path))?.[1]?.toLowerCase()] || '';

const START = '^\\s*';
const NOT_CALL = '(?!\\s*(?:return|else|throw|new|await|yield|case|goto|delete|if|while|for|switch|co_return|co_await|assert|print|using|import|package)\\b)';
/** [what it is, the pattern] per language; the first that fits names it. n: the name, ready for a pattern. */
const DEFS = {
  js: (n) => [
    ['function', `\\bfunction\\s*\\*?\\s*${n}\\s*[<(]`],
    ['class', `\\bclass\\s+${n}(?![\\w$])`],
    ['type', `${START}(?:export\\s+)?(?:default\\s+)?(?:declare\\s+)?(?:const\\s+)?(?:interface|type|enum|namespace)\\s+${n}(?![\\w$])`],
    ['variable', `\\b(?:const|let|var)\\s+${n}(?![\\w$])`],
    ['variable', `\\b(?:const|let|var)\\s*[{[][^=;]*(?<![\\w$.])${n}(?![\\w$]|\\s*:)[^=;]*[}\\]]\\s*=`],
    ['method', `(?:\\.prototype|\\bexports)\\.${n}\\s*=(?!=)`],
    ['method', `${START}(?:(?:public|private|protected|static|override|abstract|readonly|async|get|set)\\s+)*[*#]?${n}\\s*(?:<[^>]*>)?\\([^;]*\\)\\s*(?::[^{;]+)?\\{\\s*(?:\\}|\\S.*)?$`],
    ['method', `${START}(?:(?:public|private|protected|static|override|readonly)\\s+)*#?${n}\\s*[:=]\\s*(?:async\\s*)?(?:function\\b|\\([^)]*\\)\\s*(?::[^=]+)?=>|[\\w$]+\\s*=>)`],
    ['field', `${START}(?:(?:public|private|protected|static|readonly|declare)\\s+)+#?${n}\\s*[?!]?\\s*[:=;]`],
  ],
  py: (n) => [
    ['function', `${START}(?:async\\s+)?def\\s+${n}\\s*[(\\[]`],
    ['class', `${START}class\\s+${n}\\b`],
    ['type', `${START}type\\s+${n}\\s*[\\[=]`],
    ['variable', `^(?:    )?${n}\\s*(?::[^=]+)?=(?!=)`],
    ['field', `${START}self\\.${n}\\s*(?::[^=]+)?=(?!=)`],
  ],
  jvm: (n) => [
    ['class', `\\b(?:class|interface|enum|record|object|@interface|typealias)\\s+${n}\\b`],
    ['function', `\\bfun\\s+(?:<[^>]*>\\s*)?(?:[\\w<>?.,\\s]+\\.)?${n}\\s*\\(`],
    ['variable', `\\b(?:val|var)\\s+(?:[\\w<>?]+\\.)?${n}\\b`],
    ['method', `${START}${NOT_CALL}(?:@\\w+(?:\\([^)]*\\))?\\s+)*(?:[\\w<>\\[\\],.?&]+\\s+)+${n}\\s*\\([^;=]*(?:\\{.*)?$`],
    ['method', `${START}(?:(?:public|private|protected|abstract|native|static|default|synchronized)\\s+)+[\\w<>\\[\\],.? ]*\\b${n}\\s*\\([^=]*\\)[^={]*;`], // no body: an interface, native
    ['constructor', `${START}(?:public|private|protected)\\s+${n}\\s*\\(`],
    ['field', `${START}(?:(?:public|private|protected|static|final|volatile|transient)\\s+)+[\\w<>\\[\\],.? ]+\\s${n}\\s*[=;]`],
  ],
  c: (n) => [
    ['macro', `^\\s*#\\s*define\\s+${n}\\b`],
    ['type', `\\b(?:struct|class|union|enum(?:\\s+(?:class|struct))?|namespace|concept)\\s+(?:\\w+\\s+)?${n}\\s*(?:final\\s*)?(?::[^:].*)?(?:\\{.*)?$`],
    ['type', `\\btypedef\\b.*\\b${n}\\s*(?:\\[[^\\]]*\\])?;`],
    ['type', `^\\s*\\}\\s*${n}\\s*;`],
    ['type', `\\busing\\s+${n}\\s*=`],
    ['function', `${START}${NOT_CALL}(?:[\\w:<>,~\\[\\]]+[\\s*&]+)+(?:\\w+(?:<[^>]*>)?::)*${n}\\s*\\([^;=]*(?:\\{.*)?$`],
    ['method', `^(?:\\w+(?:<[^>]*>)?::)+~?${n}\\s*\\([^;]*$`],
    ['declaration', `${START}${NOT_CALL}(?:(?:extern|static|virtual|inline|constexpr|const|unsigned|signed)\\s+)*[\\w:<>]+[\\s*&]+${n}\\s*\\([^=]*\\)[^={(]*(?:=\\s*(?:0|default|delete)\\s*)?;`],
    ['variable', `^(?!(?:struct|class|union|enum)\\s+\\w+\\s*;)${NOT_CALL}(?:(?:extern|static|const|constexpr|volatile|unsigned|signed)\\s+)*[\\w:<>]+[\\s*&]+${n}\\s*(?:\\[[^\\]]*\\])*\\s*(?:=(?!=)|;)`],
  ],
  go: (n) => [
    ['function', `^func\\s+${n}\\s*[(\\[]`],
    ['method', `^func\\s*\\([^)]*\\)\\s*${n}\\s*\\(`],
    ['type', `${START}type\\s+${n}\\b`],
    ['type', `^\\t${n}\\s+(?:struct|interface)\\s*\\{`],
    ['variable', `${START}(?:var|const)\\s+${n}\\b`],
    ['variable', `^\\t${n}\\s*(?:[\\w.*\\[\\]]+\\s*)?=(?!=)`],
  ],
  rs: (n) => [
    ['function', `\\bfn\\s+${n}\\s*[<(]`],
    ['type', `\\b(?:struct|enum|trait|union|type|mod)\\s+${n}\\b`],
    ['macro', `\\bmacro_rules!\\s*${n}\\b`],
    ['variable', `\\b(?:const|static(?:\\s+mut)?)\\s+${n}\\s*:`],
    ['impl', `${START}(?:unsafe\\s+)?impl\\b[^{]*?\\b${n}\\b`],
  ],
};
const IMPORT = {
  js: /^\s*(?:import\b|export\s*(?:\*|\{[^}]*\}\s*from)|(?:const|let|var)\s.*=\s*(?:await\s+import|require)\s*\()|^\s*\}\s*from\s/,
  py: /^\s*(?:from\s+\S+\s+import|import)\b/,
  jvm: /^\s*import\b/,
  c: /^\s*(?:#\s*include|using\s+(?:\w+::)+)/,
  go: /^\s*import\b/,
  rs: /^\s*(?:pub(?:\([^)]*\))?\s+)?(?:use|extern\s+crate)\b/,
};

/** The code with comments and strings blanked out, every line and column where it was. */
export function codeOnly(text, lang) {
  // a template string (`…${name}…`) stays: names are used inside it. A string ends with its line; a comment that is
  // never closed is none (a /* inside a pattern)
  const re =
    lang === 'py' ? /"""[\s\S]*?"""|'''[\s\S]*?'''|"(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])*'|#[^\n]*/g
    : lang === 'rs' ? /\/\*[\s\S]*?\*\/|\/\/[^\n]*|"(?:\\[\s\S]|[^"\\])*"/g // ' begins a lifetime as often as a letter
    : lang === 'js' ? /(?<![\w*])\/\*[\s\S]*?\*\/|(?<!:)\/\/[^\n]*|"(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])*'/g // not https:// or src/*.js in a template
    : /\/\*[\s\S]*?\*\/|\/\/[^\n]*|"(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])*'/g;
  return text.replace(re, (m, at) => {
    if (lang === 'c' && /^["']/.test(m) && /#\s*include\s*$/.test(text.slice(text.lastIndexOf('\n', at) + 1, at))) return m;
    return m.replace(/[^\n]/g, ' ');
  });
}

const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/**
 * files: [{ path }]; textOf(path) → text or null.
 * → { name, defs: [{ path, line, kind, text }], uses: [{ path, line, text, imported }], files (searched), near: [names like it] }
 */
export function findSymbol(files, textOf, rawName) {
  // "Player.jump", "player::Jump", "#count": the last part is the name
  const name = String(rawName || '').trim().replace(/\(.*$/, '').split(/\.|::|->|#/).filter(Boolean).pop() || '';
  if (!/^[\p{L}_$][\p{L}\p{N}_$]*$/u.test(name)) throw new Error('name must be one name as it stands in the code (a function, class, variable…). For any other text use grep_files.');
  const n = esc(name);
  const word = new RegExp(`(?<![\\p{L}\\p{N}_$])${n}(?![\\p{L}\\p{N}_$])`, 'u');
  const pats = {};
  const defs = [];
  const uses = [];
  const near = new Map();
  const low = name.toLowerCase();
  let searched = 0;
  for (const { path } of files) {
    const lang = langOf(path);
    const text = lang ? textOf(path) : null;
    if (text == null) continue;
    searched++;
    if (!text.includes(name)) {
      if (!defs.length && !uses.length && text.toLowerCase().includes(low)) for (const m of text.match(/[\p{L}_$][\p{L}\p{N}_$]*/gu) || []) if (m.toLowerCase().includes(low)) near.set(m, (near.get(m) || 0) + 1);
      continue;
    }
    const lines = text.split('\n');
    const code = codeOnly(text, lang).split('\n');
    const ps = (pats[lang] ||= DEFS[lang](n).map(([kind, re]) => [kind, new RegExp(re)]));
    code.forEach((l, i) => {
      if (!word.test(l)) {
        if (l.includes(name)) for (const m of l.match(/[\p{L}_$][\p{L}\p{N}_$]*/gu) || []) if (m !== name && m.includes(name)) near.set(m, (near.get(m) || 0) + 1);
        return;
      }
      const at = { path, line: i + 1, text: lines[i].trim() };
      const imported = IMPORT[lang].test(l);
      const kind = l.length > 2000 || imported ? '' : ps.find(([, re]) => re.test(l))?.[0]; // a minified line has no shape
      if (kind) defs.push({ ...at, kind });
      else uses.push({ ...at, imported });
    });
  }
  return { name, defs, uses, files: searched, near: [...near].sort((a, b) => b[1] - a[1]).slice(0, 8).map(([k]) => k) };
}

const PER_FILE = 12;
const clip = (s) => (s.length > 170 ? s.slice(0, 169) + '…' : s);
const many = (k, one) => `${k} ${one}${k === 1 ? '' : 's'}`;

/** For the assistant: definitions first, then the uses, file by file (the files with a definition, then the most uses). */
export function formatSymbol(r, { max = 80, only = 'all' } = {}) {
  if (!r.defs.length && !r.uses.length) return `No "${r.name}" in the code of ${many(r.files, 'file')} (JS/TS, Python, Java/Kotlin, C/C++, Go, Rust; comments and strings left out).${r.near.length ? ` Names like it: ${r.near.join(', ')}.` : ''} grep_files searches all text.`;
  const out = [`${r.name}: ${many(r.defs.length, 'definition')}, ${many(r.uses.length, 'use')} (by the shape of the line – the same name in another class counts too)`];
  const group = (list) => {
    const g = new Map();
    for (const x of list) g.set(x.path, [...(g.get(x.path) || []), x]);
    return g;
  };
  let left = max;
  out.push('', r.defs.length ? 'Defined in' : 'Defined: not in these files (a library, or made in a way that is not seen here)');
  const defs = r.defs.slice(0, max);
  for (const [p, xs] of group(defs)) out.push(p, ...xs.map((x) => `  ${x.line}│ [${x.kind}] ${clip(x.text)}`));
  if (r.defs.length > defs.length) out.push(`… and ${r.defs.length - defs.length} more definitions – give a path`);
  left -= defs.length;
  if (only === 'definitions') return out.join('\n');
  if (r.uses.length) {
    out.push('', 'Used in');
    const home = new Set(r.defs.map((d) => d.path));
    const groups = [...group(r.uses)].sort((a, b) => home.has(b[0]) - home.has(a[0]) || b[1].length - a[1].length);
    let files = 0;
    for (const [p, xs] of groups) {
      if (left <= 0) break;
      const shown = xs.slice(0, Math.min(PER_FILE, left));
      left -= shown.length;
      files++;
      out.push(`${p} (${xs.length})`, ...shown.map((x) => `  ${x.line}│ ${x.imported ? '[import] ' : ''}${clip(x.text)}`));
      if (xs.length > shown.length) out.push(`  … ${xs.length - shown.length} more here`);
    }
    if (groups.length > files) out.push(`… and ${many(groups.length - files, 'more file')}: ${groups.slice(files, files + 30).map(([p, xs]) => `${p} (${xs.length})`).join(', ')}`);
  }
  return out.join('\n');
}
