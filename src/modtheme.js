// The colours a mod may give the app (decisions 578, 638, 639): plain colours, and one gradient behind the chat with
// fixed limits. Whatever is not used, changed or hard to read is said in words, so that whoever wrote the mod knows
// what is on screen without a screenshot.

export const THEME_KEYS = ['bg', 'bg-2', 'bg-3', 'line', 'text', 'text-2', 'text-3', 'accent', 'accent-ink', 'user', 'danger', 'code', 'rp-action', 'rp-quote'];
const HEX = /^#[0-9a-f]{6}$/i;
/** The app's own colours (style.css), for what a theme leaves out. */
export const APP_COLOURS = { dark: { bg: '#0b0b0c', text: '#ececee', 'text-2': '#a1a1a8' }, light: { bg: '#fbfbfa', text: '#18181b', 'text-2': '#55555c' } };
export const MAX_STOPS = 4;
const EXAMPLE = "background: { colors: ['#3a0d2e', '#0d1b3a'], angle: 160 }";

const rgb = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
const hex = (c) => '#' + c.map((x) => Math.round(x).toString(16).padStart(2, '0')).join('');
const mix = (a, b, t) => a.map((x, i) => x + (b[i] - x) * t);
const lum = (c) => c.map((x) => (x /= 255) <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4).reduce((n, x, i) => n + x * [0.2126, 0.7152, 0.0722][i], 0);
/** WCAG contrast of two #rrggbb colours or [r, g, b]. */
export function contrast(a, b) {
  const [x, y] = [a, b].map((c) => lum(typeof c === 'string' ? rgb(c) : c)).sort((p, q) => q - p);
  return (x + 0.05) / (y + 0.05);
}
const colour = (half, side, k) => (HEX.test(String(half?.[k] ?? '')) ? half[k] : APP_COLOURS[side][k]);

/**
 * background of one half → { css, said } or { off: why }. Colours too bright (or dark) for the text are mixed with bg
 * until text reads at 4.5:1 and text-2 at 3:1 everywhere, also between two colours.
 */
export function themeGradient(half, side) {
  const g = half?.background;
  if (g == null) return null;
  const no = (why) => ({ off: `${side}.background is not used: ${why}. It is written like this: ${EXAMPLE}` });
  if (typeof g !== 'object' || Array.isArray(g)) return no('it is an object, not CSS');
  const extra = Object.keys(g).filter((k) => k !== 'colors' && k !== 'angle');
  if (extra.length) return no(`there is only colors and angle, no ${extra.slice(0, 4).join(', ')}`);
  if (!Array.isArray(g.colors) || g.colors.length < 2 || g.colors.length > MAX_STOPS) return no(`colors is a list of 2 to ${MAX_STOPS} colours`);
  const bad = g.colors.find((c) => !HEX.test(String(c)));
  if (bad !== undefined) return no(`"${String(bad).slice(0, 40)}" is no #rrggbb colour`);
  const angle = g.angle ?? 180;
  if (!Number.isInteger(angle) || angle < 0 || angle > 359) return no('angle is a whole number from 0 to 359 (180: from top to bottom, 90: from left to right)');
  const [bg, text, text2] = ['bg', 'text', 'text-2'].map((k) => rgb(colour(half, side, k)));
  const stops = g.colors.map(rgb);
  const readable = (x) => contrast(x, text) >= 4.5 && contrast(x, text2) >= 3;
  if (!readable(bg)) return no(`text (${hex(text)}) and text-2 (${hex(text2)}) cannot be read on bg (${hex(bg)}) itself, so no gradient can help`);
  const at = (c, p) => mix(bg, c, p / 100).map(Math.round);
  const between = (x, y) => [1, 2, 3, 4, 5, 6, 7].every((n) => readable(mix(x, y, n / 8)));
  // each colour as far as it alone needs it; then all a little more while a place between two of them is too bright
  const keep = stops.map((c) => {
    let p = 100;
    while (p > 0 && !readable(at(c, p))) p -= 5;
    return p;
  });
  while (keep.some((p) => p > 0) && !keep.every((p, i) => !i || between(at(stops[i - 1], keep[i - 1]), at(stops[i], p)))) keep.forEach((p, i) => (keep[i] = Math.max(0, p - 5)));
  const shown = stops.map((c, i) => hex(at(c, keep[i])));
  return {
    css: `linear-gradient(${angle}deg,${shown.join(',')})`,
    said: `Gradient behind the chat in the ${side} look: ${shown.join(' → ')}, ${angle}°${keep.some((p) => p < 100) ? ` (toned down to ${keep.join('%, ')}% of the colours asked for, the rest is bg, so that text stays readable; brighter ones end up the same way)` : ', exactly the colours asked for'}`,
  };
}

/** What a theme asks for and does not get (decision 638). */
export function themeRefused(theme) {
  const out = [];
  for (const side of ['dark', 'light']) {
    for (const [k, v] of Object.entries(theme?.[side] || {})) {
      if (k === 'background') continue;
      if (!THEME_KEYS.includes(k)) out.push(`${side}.${k} is no colour of the app (there are: ${THEME_KEYS.join(', ')}, and background for a gradient)`);
      else if (!HEX.test(String(v ?? ''))) out.push(`${side}.${k} is "${String(v).slice(0, 60)}", and only one colour as #rrggbb works here${/gradient/i.test(String(v)) ? `. A gradient goes beside it: ${EXAMPLE}` : ''}`);
    }
    const g = themeGradient(theme?.[side], side);
    if (g?.off) out.push(g.off);
  }
  for (const k of Object.keys(theme || {})) if (k !== 'dark' && k !== 'light') out.push(`"${k}" is not used: colours go in { light: {…}, dark: {…} }`);
  return out.slice(0, 6);
}

/** What a theme puts on screen, in words: the looks it covers, its gradients, text that is hard to read. */
export function themeSaid(theme) {
  const halves = ['dark', 'light'].filter((s) => sheet(theme?.[s], s));
  if (!halves.length) return [];
  const out = [`Colours of the whole app${halves.length === 1 ? `, in the ${halves[0]} look only` : ''}`];
  for (const side of halves) {
    const g = themeGradient(theme[side], side);
    if (g?.said) out.push(g.said);
    const c = contrast(colour(theme[side], side, 'text'), colour(theme[side], side, 'bg'));
    if (c < 4.5) out.push(`Hard to read in the ${side} look: text on bg has a contrast of ${c.toFixed(1)}, it should be 4.5 or more`);
  }
  return out;
}

// the bars let the gradient through, and the app's own soft gradient makes room for it (style.css)
const sheet = (half, side) => {
  const vars = THEME_KEYS.filter((k) => HEX.test(String(half?.[k] ?? ''))).map((k) => `--${k}${k.startsWith('rp-') ? '-def' : ''}:${half[k]}`);
  const g = themeGradient(half, side);
  if (g?.css) vars.push(`--app-back:${g.css}`, '--bar-back:transparent', '--soft-back:none');
  return vars.join(';');
};
/** { dark: { bg: '#…' }, light: {…} } → a style sheet of colours and nothing else; '' when there is nothing in it. */
export function themeCss(theme) {
  const dark = sheet(theme?.dark, 'dark');
  const light = sheet(theme?.light, 'light');
  const system = (kind, css) => `@media (prefers-color-scheme:${kind}){html:root:not([data-theme]){${css}}}`;
  return [dark && `html:root[data-theme="dark"],html:root[data-theme="amoled"]{${dark}}`, dark && system('dark', dark), light && `html:root[data-theme="light"]{${light}}`, light && system('light', light)].filter(Boolean).join('\n');
}
