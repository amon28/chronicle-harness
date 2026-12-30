// The lines of a tool's output that say what went wrong, for an old result that is shortened (context.js) and for the
// record of a compacted chat (foldcontext.js). Pure and deterministic: a request built twice must be the same text.

const LINE = 120; // characters kept of a line
const ANY = /error|exception|fail|npm ERR|^E {3}|fatal|panic|segmentation|core dumped|traceback|undefined reference|no such file|cannot find|denied|exit code|timed out|killed|not found|^\s*(?:[✕✗✘✖×❌]|not ok\b)/i;
// says it by name: what programs print for a real failure. "HttpError.js" is a file, not an error, hence what must follow
const NAMED = /[a-z](?:Error|Exception)(?=$|[:;,)\]\s])|\bFAIL(?:ED)?\b|\bnpm ERR!|^E {3}/;
// also a failed test's mark at the start, and ESLint's "42:7  error  …"
const NAMED_ANY = /\berror(?:\[\w+\])?:|\berror TS\d|^\s*\d+:\d+\s+error\b|^\s*(?:[✕✗✘✖×❌]\s|not ok\b)|\bnpm error\b|\bfatal\b|\bpanic(?:ked)?\b|segmentation fault|core dumped|undefined reference|no such file|cannot find (?:module|package|symbol)|permission denied/i;
// may be one; a word in a path ("src/error.js built") is not
const MAYBE = /(?<![\w/\\])(?:error|failed|exception|traceback|exit code [1-9]|TIMED OUT|KILLED|not found|denied)(?![\w/\\]|[.-]\w)/i;
// a test that passed or only starts, whatever its name says ("✓ parse throws SyntaxError") – unless the line counts
// failures too
const PASSED = /^\s*(?:# Subtest:|=== RUN\b|[✓✔√✅]|ok\s+\d|PASS(?:ED)?\b|--- PASS|\[ +OK \])|(?:\.\.\. ok|\bPASSED(?: +\[ *\d+%\])?)\s*$/;
const COUNTS = /\b[1-9]\d* (?:errors?|fail(?:ed|ures?|ing)?)\b/i;
// "0 failed, 12 passed" and "Failed: 0" are good news: taken out before looking, the rest of the line still counts.
// A name before the number ("worker 0 failed") makes it a real one.
const NONE = /(^\s{0,8}|[^\w\s]\s{1,3}|[([|;,]|\b(?:with|and) )0 (?:errors?|exceptions?|fail(?:ed|ures?|ing)?)\b/gi;
const NONE_AFTER = /\b(?:errors?|exceptions?|fail(?:ed|ures?|ing)?)\s{0,3}[:=]\s{0,3}0(?=\s*(?:$|[,;|)\]]))/gi;

/** n of the list: the first ones and the last – the first failure is often the cause, the last one what came of it. */
const ends = (list, n) => (list.length <= n ? list : n < 2 ? list.slice(0, n) : [...list.slice(0, n - 1), list.at(-1)]);

/**
 * → up to `max` lines that say what failed, in their order, each once and clipped. The named ones first, but of three or
 * more places one is kept for a "maybe": names also stand in harmless lines, and a real failure can come without one.
 */
export function errorLines(text, max = 3) {
  const named = new Map(); // line → where
  const maybe = new Map();
  String(text ?? '')
    .split('\n')
    .forEach((raw, i) => {
      if (!ANY.test(raw) || (PASSED.test(raw) && !COUNTS.test(raw))) return;
      const l = raw.replace(NONE, '$1').replace(NONE_AFTER, '');
      const to = NAMED.test(l) || NAMED_ANY.test(l) ? named : MAYBE.test(l) ? maybe : null;
      const line = raw.trim().slice(0, LINE);
      if (to && !to.has(line)) to.set(line, i);
    });
  const rest = [...maybe].filter(([l]) => !named.has(l));
  const first = ends([...named], max > 2 && rest.length ? max - 1 : max);
  return [...first, ...ends(rest, max - first.length)].sort((a, b) => a[1] - b[1]).map(([l]) => l);
}
