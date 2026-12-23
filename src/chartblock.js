/**
 * The ```chart block (decision 616): a few numbers in JSON, drawn by the app itself as a chart.
 *
 * This file is the pure part – reading and checking the block, and drawing it as SVG text. Every word from the model is
 * escaped and every number checked, so nothing it writes can become markup. The card around it (the values on a tap,
 * the table, "Save picture") is app/chart-ui.js.
 */

export const CHART_TYPES = ['bar', 'line', 'area', 'pie', 'scatter'];
export const MAX_POINTS = 500;
const MAX_SERIES = 8;
const MAX_SLICES = 6; // a pie with more parts cannot be read: the smallest go together as "Other"
const MAX_COLOURED_DOTS = 3; // any two dots can be neighbours: only the first three colours differ enough for that

// Eight colours in a fixed order, checked for colour-blind eyes on the app's light and dark background. The order is
// what keeps neighbours apart: do not sort it, and do not add a ninth.
const PALETTE = {
  light: ['#257de0', '#f47230', '#00b894', '#f2a600', '#ee7fac', '#008a17', '#6a4ce2', '#ec4647'],
  dark: ['#338ced', '#e76624', '#00a888', '#d28e05', '#e24d8b', '#0aac23', '#9887ef', '#eb6263'],
};
const INK = {
  light: { bg: '#fbfbfa', text: '#18181b', dim: '#55555c', grid: '#e4e4e0', axis: '#b9b9b4', other: '#8a8a90' },
  dark: { bg: '#0b0b0c', text: '#ececee', dim: '#a1a1a8', grid: '#26262a', axis: '#48484e', other: '#85858c' },
};
const FONT = "system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif";

const str = (v, max) => (typeof v === 'string' || typeof v === 'number' ? String(v).replace(/\s+/g, ' ').trim().slice(0, max) : '');
/** A number, also one written as text ("1,200", "12.5 %"). null = no value there; undefined = not a number. */
function num(v) {
  if (v == null || v === '') return null;
  if (typeof v === 'number') return Number.isFinite(v) && Math.abs(v) < 1e15 ? v : undefined;
  if (typeof v !== 'string') return undefined;
  const t = v.trim().replace(/^[€$£¥]\s*/, '').replace(/\s*[€$£¥%]$/, '');
  if (/^(null|n\/a|-|–)$/i.test(t)) return null;
  const n = /^[+-]?\d{1,3}(,\d{3})+(\.\d+)?$/.test(t) ? Number(t.replace(/,/g, '')) : /^[+-]?(\d+(\.\d+)?|\.\d+)(e[+-]?\d+)?$/i.test(t) ? Number(t) : NaN;
  return Number.isFinite(n) && Math.abs(n) < 1e15 ? n : undefined;
}

/**
 * The block's text → { ok: true, doc } or { ok: false, error } (it finishes "This chart could not be drawn: …").
 * doc: { type, title, unit, x, y, labels, stacked, sideways, series: [{ name, data }], left }: data is a number or null
 * per label; for scatter it is [x, y] pairs. Chart.js's own form (data.labels, data.datasets) is read too – many models
 * write that whatever they are told.
 */
export function parseChart(text) {
  const no = (error) => ({ ok: false, error });
  const raw = String(text ?? '').trim();
  if (!raw) return no('it is empty');
  if (raw.length > 100000) return no('it is too long');
  let d;
  try {
    d = JSON.parse(raw);
  } catch {
    try {
      d = JSON.parse(raw.replace(/,(\s*[}\]])/g, '$1')); // a comma too many is no reason to show code
    } catch {
      return no(/[}\]]$/.test(raw) ? 'its JSON has a mistake in it' : 'its JSON is not finished');
    }
  }
  if (!d || typeof d !== 'object' || Array.isArray(d)) return no('it is not a JSON object');
  const asked = str(d.type, 30).toLowerCase();
  let type = { column: 'bar', columns: 'bar', bars: 'bar', horizontalbar: 'bar', lines: 'line', donut: 'pie', doughnut: 'pie', points: 'scatter' }[asked] || asked;
  if (!type) type = 'bar';
  if (!CHART_TYPES.includes(type)) return no(`there is no "${asked}" chart here (bar, line, area, pie and scatter are)`);
  const inner = d.data && typeof d.data === 'object' && !Array.isArray(d.data) ? d.data : null;
  const lists = [d.series, d.datasets, inner?.series, inner?.datasets].find(Array.isArray) || (Array.isArray(d.data) ? [{ data: d.data }] : Array.isArray(d.values) ? [{ data: d.values }] : null);
  if (!lists?.length) return no('it has no numbers ("series")');
  // "series": [3, 5, 2] – one series written without its object
  const sets = lists.every((v) => typeof v !== 'object' || v === null) ? [{ data: lists }] : lists;
  let labels = [d.labels, inner?.labels, d.categories].find(Array.isArray)?.slice(0, MAX_POINTS).map((x) => str(x, 60)) || [];

  const series = [];
  let left = Math.max(0, sets.length - 24);
  for (const [i, s] of sets.slice(0, 24).entries()) {
    let list = Array.isArray(s) ? s : s?.data ?? s?.values ?? s?.points;
    const name = str(s?.name ?? s?.label ?? s?.title, 60) || (sets.length > 1 ? `Series ${i + 1}` : '');
    if (!Array.isArray(list)) return no(`${name || 'the series'} has no list of numbers ("data")`);
    left += Math.max(0, list.length - MAX_POINTS);
    list = list.slice(0, MAX_POINTS);
    const data = [];
    for (const [k, v] of list.entries()) {
      const where = `${name ? `${name}, ` : ''}value ${k + 1}`;
      if (type === 'scatter') {
        const [x, y] = Array.isArray(v) ? v.map(num) : v && typeof v === 'object' ? [num(v.x), num(v.y)] : [num(d.labels?.[k]) ?? k + 1, num(v)];
        if (x === undefined || y === undefined) return no(`${where} is not a pair of numbers`);
        if (x != null && y != null) data.push([x, y]);
      } else {
        // { label, value } beside a missing "labels" list
        const o = v && typeof v === 'object' && !Array.isArray(v) ? v : null;
        if (o && !labels[k]) labels[k] = str(o.label ?? o.name ?? o.x, 60);
        const n = num(o ? o.value ?? o.y : v);
        if (n === undefined) return no(`${where} is not a number`);
        data.push(n);
      }
    }
    series.push({ name, data });
  }
  if (!series.some((s) => s.data.some((v) => v != null))) return no('it has no numbers');

  const doc = { type, title: str(d.title, 120), unit: str(d.unit, 16), x: str(d.x ?? d.xLabel, 40), y: str(d.y ?? d.yLabel, 40), labels: [], series, left };
  if (type === 'scatter') return { ok: true, doc };
  const n = Math.max(labels.length, ...series.map((s) => s.data.length));
  doc.labels = Array.from({ length: n }, (_, i) => labels[i] || String(i + 1));
  for (const s of series) while (s.data.length < n) s.data.push(null);
  if (type === 'pie') {
    doc.series = [series[0]];
    const p = series[0].data;
    if (p.some((v) => v < 0)) return no('a pie cannot show numbers below zero');
    if (!p.some((v) => v > 0)) return no('all its numbers are zero');
    return { ok: true, doc };
  }
  doc.stacked = (d.stacked === true || d.options?.scales?.y?.stacked === true) && series.length > 1;
  // a pile of areas only means something when every part is above zero
  if (type === 'area' && doc.stacked && series.some((s) => s.data.some((v) => v < 0))) doc.stacked = false;
  doc.sideways = type === 'bar' && (d.horizontal === true || asked === 'horizontalbar' || d.options?.indexAxis === 'y');
  return { ok: true, doc };
}

// ---------- numbers ----------

/** 1234.5 → "1,234.5"; as many decimals as the number needs, at most two below 1000. */
export function fmtNum(v) {
  if (v == null) return '–';
  const a = Math.abs(v);
  return v.toLocaleString('en-US', a && a < 0.01 ? { maximumSignificantDigits: 2 } : { maximumFractionDigits: a >= 1000 ? 1 : 2 });
}
/** The number with its unit: "$12", "12 €", "40%". */
export function fmtValue(v, unit) {
  const t = fmtNum(v);
  if (!unit || v == null) return t;
  if (/^[$£¥]$/.test(unit)) return v < 0 ? `-${unit}${t.slice(1)}` : unit + t;
  return /^[%°]/.test(unit) ? t + unit : `${t} ${unit}`;
}
const short = (v) => (Math.abs(v) >= 1e9 ? `${fmtNum(v / 1e9)}B` : Math.abs(v) >= 1e6 ? `${fmtNum(v / 1e6)}M` : `${fmtNum(v / 1e3)}K`);

/** Round numbers for an axis from min to max. → { from, to, ticks, label(v) } */
export function niceScale(min, max, want = 5) {
  if (min === max) {
    const by = Math.abs(min) || 1;
    if (min > 0) min -= by;
    else if (max < 0) max += by;
    else max += by;
  }
  const rough = (max - min) / want;
  const p = 10 ** Math.floor(Math.log10(rough));
  const step = p * ([1, 2, 2.5, 5, 10].find((m) => m * p >= rough * 0.999) || 10);
  const from = Math.floor(min / step + 1e-9) * step;
  const to = Math.ceil(max / step - 1e-9) * step;
  const ticks = [];
  for (let i = 0; i <= Math.round((to - from) / step); i++) ticks.push(Number((from + i * step).toPrecision(12)));
  const big = Math.max(Math.abs(from), Math.abs(to)) >= 10000;
  return { from: ticks[0], to: ticks.at(-1), ticks, label: (v) => (big && v !== 0 ? short(v) : fmtNum(v)) };
}

// ---------- drawing ----------

const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const r1 = (n) => Math.round(n * 10) / 10;
/** About how wide a text is: there is no page here to measure it on. */
export const textWidth = (s, size) => [...String(s)].reduce((w, c) => w + (/[\u1100-\u9fff\uac00-\ud7af\uff00-\uff60\u{1f300}-\u{1faff}]/u.test(c) ? 1.05 : /[ilj.,:;'|!()[\] ]/.test(c) ? 0.32 : /[mwMW%@]/.test(c) ? 0.9 : /[A-Z]/.test(c) ? 0.68 : 0.56), 0) * size;
function fitText(s, size, room) {
  if (textWidth(s, size) <= room) return s;
  const a = [...s];
  while (a.length > 1 && textWidth(`${a.join('')}…`, size) > room) a.pop();
  return `${a.join('').trimEnd()}…`;
}

/** The first eight series are drawn; what is left out is in the table, and the card says so. */
export const drawnSeries = (doc) => doc.series.slice(0, doc.type === 'scatter' ? SHAPES.length : MAX_SERIES);
/** A pie's parts, the biggest first; the small ones of more than six together. → [{ label, value, share }] */
export function pieParts(doc) {
  const all = doc.labels.map((label, i) => ({ label, value: doc.series[0].data[i] || 0 })).filter((p) => p.value > 0).sort((a, b) => b.value - a.value);
  const parts = all.length > MAX_SLICES ? [...all.slice(0, MAX_SLICES - 1), { label: `Other (${all.length - MAX_SLICES + 1})`, value: all.slice(MAX_SLICES - 1).reduce((n, p) => n + p.value, 0), other: true }] : all;
  const sum = parts.reduce((n, p) => n + p.value, 0);
  return parts.map((p) => ({ ...p, share: p.value / sum }));
}
export const shareText = (s) => `${s > 0 && s < 0.01 ? '<1' : Math.round(s * 100)}%`;

// a dot's shape says which group it is as well as its colour
const SHAPES = [
  (x, y, r) => `<circle cx="${x}" cy="${y}" r="${r}"`,
  (x, y, r) => `<rect x="${r1(x - r)}" y="${r1(y - r)}" width="${r * 2}" height="${r * 2}"`,
  (x, y, r) => `<path d="M${x} ${r1(y - r * 1.2)}L${r1(x + r * 1.2)} ${r1(y + r)}L${r1(x - r * 1.2)} ${r1(y + r)}Z"`,
  (x, y, r) => `<path d="M${x} ${r1(y - r * 1.3)}L${r1(x + r * 1.3)} ${y}L${x} ${r1(y + r * 1.3)}L${r1(x - r * 1.3)} ${y}Z"`,
  (x, y, r) => `<path d="M${r1(x - r * 1.2)} ${r1(y - r)}L${r1(x + r * 1.2)} ${r1(y - r)}L${x} ${r1(y + r * 1.2)}Z"`,
  (x, y, r) => `<path d="M${r1(x - r)} ${r1(y - r / 3)}h${r1((r * 2) / 3)}v${r1((-r * 2) / 3)}h${r1((r * 2) / 3)}v${r1((r * 2) / 3)}h${r1((r * 2) / 3)}v${r1((r * 2) / 3)}h${r1((-r * 2) / 3)}v${r1((r * 2) / 3)}h${r1((-r * 2) / 3)}v${r1((-r * 2) / 3)}h${r1((-r * 2) / 3)}Z"`,
];
export function seriesColour(doc, i, dark) {
  if (doc.type === 'scatter' && i >= MAX_COLOURED_DOTS) return INK[dark ? 'dark' : 'light'].other;
  return PALETTE[dark ? 'dark' : 'light'][i];
}

/** The names with their colours. → [{ name, colour, shape? }]; empty for one series (the title says what it is). */
export function legendOf(doc, dark) {
  if (doc.type === 'pie') return pieParts(doc).map((p, i) => ({ name: p.label, value: `${fmtValue(p.value, doc.unit)} · ${shareText(p.share)}`, colour: p.other ? INK[dark ? 'dark' : 'light'].other : PALETTE[dark ? 'dark' : 'light'][i] }));
  const s = drawnSeries(doc);
  return s.length < 2 ? [] : s.map((x, i) => ({ name: x.name, colour: seriesColour(doc, i, dark), ...(doc.type === 'scatter' ? { shape: i } : {}) }));
}
/** A legend's mark as SVG (12 × 12). */
export const legendMark = (l) => `${(SHAPES[l.shape] || ((x, y) => `<rect x="${x - 5}" y="${y - 5}" width="10" height="10" rx="3"`))(6, 6, 4)} fill="${l.colour}"/>`;

/** What a tap says: { head, rows: [{ name, value, colour }] } for hit number i of chartSvg's `hits`. */
export function chartReadout(doc, hit, dark) {
  if (doc.type === 'pie') {
    const p = pieParts(doc)[hit.i];
    return { head: p.label, rows: [{ name: '', value: `${fmtValue(p.value, doc.unit)} · ${shareText(p.share)}`, colour: legendOf(doc, dark)[hit.i].colour }] };
  }
  if (doc.type === 'scatter') {
    const [x, y] = doc.series[hit.s].data[hit.i];
    return { head: doc.series[hit.s].name, rows: [{ name: doc.x || 'x', value: fmtNum(x), colour: '' }, { name: doc.y || 'y', value: fmtValue(y, doc.unit), colour: seriesColour(doc, hit.s, dark) }] };
  }
  const rows = drawnSeries(doc).map((s, i) => ({ name: s.name, value: fmtValue(s.data[hit.i], doc.unit), colour: seriesColour(doc, i, dark) }));
  if (doc.stacked) rows.push({ name: 'Together', value: fmtValue(drawnSeries(doc).reduce((n, s) => n + (s.data[hit.i] || 0), 0), doc.unit), colour: '' });
  return { head: doc.labels[hit.i], rows };
}

/** The numbers as rows of text, the first row the headings. */
export function chartTable(doc) {
  if (doc.type === 'scatter') return [[...(doc.series.length > 1 ? ['Group'] : []), doc.x || 'x', (doc.y || 'y') + (doc.unit ? ` (${doc.unit})` : '')], ...doc.series.flatMap((s) => s.data.map(([x, y]) => [...(doc.series.length > 1 ? [s.name] : []), fmtNum(x), fmtNum(y)]))];
  if (doc.type === 'pie') {
    const sum = doc.series[0].data.reduce((n, v) => n + (v || 0), 0);
    return [['', doc.series[0].name || doc.unit || 'Value', 'Share'], ...doc.labels.map((l, i) => [l, fmtValue(doc.series[0].data[i], doc.unit), shareText((doc.series[0].data[i] || 0) / sum)])];
  }
  return [[doc.x || '', ...doc.series.map((s) => s.name || doc.y || doc.unit || 'Value')], ...doc.labels.map((l, i) => [l, ...doc.series.map((s) => fmtValue(s.data[i], doc.unit))])];
}

/**
 * The chart as SVG. opts: { width (px), dark, whole } – whole: with the title and the names inside, for a picture that
 * stands alone. → { svg, width, height, hits: [{ i, s?, x, y }], pick: 'x' | 'y' | 'near' | 'angle', pie? } – hits are the
 * places a tap can mean, and `pick` how to find the nearest.
 */
export function chartSvg(doc, { width = 340, dark = false, whole = false } = {}) {
  const W = Math.max(220, Math.round(width));
  const ink = INK[dark ? 'dark' : 'light'];
  const out = [];
  const hits = [];
  const text = (x, y, s, { size = 11, fill = ink.dim, anchor = 'start', weight = 400 } = {}) => out.push(`<text x="${r1(x)}" y="${r1(y)}" font-size="${size}" fill="${fill}" text-anchor="${anchor}"${weight === 400 ? '' : ` font-weight="${weight}"`}>${esc(s)}</text>`);
  const line = (x1, y1, x2, y2, stroke) => out.push(`<line x1="${r1(x1)}" y1="${r1(y1)}" x2="${r1(x2)}" y2="${r1(y2)}" stroke="${stroke}" stroke-width="1"/>`);
  let top = 8;
  if (whole) {
    if (doc.title) {
      text(12, 24, fitText(doc.title, 15, W - 24), { size: 15, fill: ink.text, weight: 600 });
      top = 36;
    }
    let x = 12;
    const names = legendOf(doc, dark);
    for (const l of names) {
      const t = fitText(l.value ? `${l.name}  ${l.value}` : l.name, 12, W - 44);
      const w = 18 + textWidth(t, 12) + 14;
      if (x > 12 && x + w > W - 12) (x = 12), (top += 18);
      out.push(`<g transform="translate(${r1(x)} ${top})">${legendMark(l)}</g>`);
      text(x + 17, top + 10, t, { size: 12 });
      x += w;
    }
    if (names.length) top += 24;
  }
  const done = (height, pick, more) => ({
    ...more,
    svg: `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${height}" viewBox="0 0 ${W} ${height}" font-family="${FONT}" stroke="none">${whole ? `<rect width="${W}" height="${height}" fill="${ink.bg}"/>` : ''}${out.join('')}</svg>`,
    width: W,
    height,
    hits,
    pick,
  });

  if (doc.type === 'pie') {
    const R = Math.min(96, (W - 32) / 2);
    const cx = W / 2;
    const cy = top + R + 4;
    const parts = pieParts(doc);
    const names = legendOf(doc, dark);
    let at = -Math.PI / 2;
    const p = (r, a) => `${r1(cx + r * Math.cos(a))} ${r1(cy + r * Math.sin(a))}`;
    for (const [i, s] of parts.entries()) {
      const to = at + s.share * Math.PI * 2;
      const mid = (at + to) / 2;
      const ri = R * 0.58;
      // one part alone is a whole ring: an arc from a point to itself draws nothing
      const d = s.share > 0.9999 ? `M${p(R, 0)}A${R} ${R} 0 1 1 ${p(R, Math.PI)}A${R} ${R} 0 1 1 ${p(R, 0)}ZM${p(ri, 0)}A${ri} ${ri} 0 1 0 ${p(ri, Math.PI)}A${ri} ${ri} 0 1 0 ${p(ri, 0)}Z` : `M${p(R, at)}A${R} ${R} 0 ${to - at > Math.PI ? 1 : 0} 1 ${p(R, to)}L${p(ri, to)}A${ri} ${ri} 0 ${to - at > Math.PI ? 1 : 0} 0 ${p(ri, at)}Z`;
      out.push(`<path data-hit="${i}" d="${d}" fill="${names[i].colour}" stroke="${ink.bg}" stroke-width="2"/>`);
      hits.push({ i, x: cx + R * 0.79 * Math.cos(mid), y: cy + R * 0.79 * Math.sin(mid), from: at + Math.PI / 2, to: to + Math.PI / 2 });
      at = to;
    }
    text(cx, cy + 5, fitText(fmtValue(parts.reduce((n, s) => n + s.value, 0), doc.unit), 15, R), { size: 15, fill: ink.text, anchor: 'middle', weight: 600 });
    return done(Math.round(cy + R + 12), 'angle', { pie: { cx, cy, r: R } });
  }

  const shown = drawnSeries(doc);
  const colour = (i) => seriesColour(doc, i, dark);
  const n = doc.labels.length;

  // the smallest and the largest value an axis must reach
  let lo = Infinity;
  let hi = -Infinity;
  const see = (v) => v != null && ((lo = Math.min(lo, v)), (hi = Math.max(hi, v)));
  if (doc.type === 'scatter') shown.forEach((s) => s.data.forEach((p) => see(p[1])));
  else if (doc.stacked)
    for (let i = 0; i < n; i++) {
      see(shown.reduce((a, s) => a + Math.max(0, s.data[i] || 0), 0));
      see(shown.reduce((a, s) => a + Math.min(0, s.data[i] || 0), 0));
    }
  else shown.forEach((s) => s.data.forEach(see));
  if (lo > hi) (lo = 0), (hi = 1); // the only numbers are in series that are not drawn
  // a bar's length is its value: from zero. A line far away from zero would be flat, so it starts where it is
  if (doc.type === 'bar' || doc.type === 'area' || (lo > 0 && lo < (hi - lo) * 2)) (lo = Math.min(0, lo)), (hi = Math.max(0, hi));

  const longest = Math.max(0, ...doc.labels.map((l) => textWidth(l, 11)));
  const scale = niceScale(lo, hi, 4);
  const tickW = Math.max(...scale.ticks.map((t) => textWidth(scale.label(t), 11)));
  const axisName = [doc.y, doc.unit].filter(Boolean).join(', ');

  // ---- bars lying down: when asked, or when the names do not fit under standing ones ----
  if (doc.type === 'bar' && (doc.sideways || (n <= 20 && longest > (W - tickW - 28) / n - 4))) {
    const lead = Math.min(W * 0.36, longest + 4);
    const x0 = 10 + lead + 6;
    const x1 = W - 12 - (shown.length === 1 && lo >= 0 ? Math.max(...shown[0].data.map((v) => textWidth(fmtValue(v, doc.unit), 11))) + 4 : 0);
    const X = (v) => x0 + ((v - scale.from) / (scale.to - scale.from)) * (x1 - x0);
    const rows = doc.stacked ? 1 : shown.length;
    const thick = rows === 1 ? 18 : Math.max(6, Math.min(14, Math.floor(44 / rows)));
    const band = rows * thick + (rows - 1) * 2 + 12;
    const bottom = top + n * band;
    const one = shown.length === 1 && lo >= 0; // the value is written at each bar's end: no axis needed
    if (!one)
      for (const t of scale.ticks) {
        line(X(t), top, X(t), bottom, t === 0 ? ink.axis : ink.grid);
        text(Math.max(x0, Math.min(X(t), W - 10 - textWidth(scale.label(t), 11) / 2)), bottom + 14, scale.label(t), { anchor: 'middle' });
      }
    else line(X(0), top, X(0), bottom, ink.axis);
    for (let i = 0; i < n; i++) {
      const y = top + i * band + 6;
      text(x0 - 6, y + (band - 12) / 2 + 4, fitText(doc.labels[i], 11, lead), { anchor: 'end', fill: ink.text });
      let up = 0;
      let down = 0;
      shown.forEach((s, k) => {
        const v = s.data[i];
        if (!v) return;
        const a = doc.stacked ? (v > 0 ? up : down) : 0;
        if (v > 0) up += v;
        else down += v;
        const far = !doc.stacked || Math.abs(a + v - (v > 0 ? topSum(shown, i) : lowSum(shown, i))) < 1e-9;
        out.push(barPath(X(a), X(a + v), y + (doc.stacked ? 0 : k * (thick + 2)), thick, colour(k), i, true, far, doc.stacked));
      });
      if (one) text(X(shown[0].data[i] || 0) + 5, y + thick / 2 + 4, fmtValue(shown[0].data[i], doc.unit));
      hits.push({ i, x: (x0 + x1) / 2, y: y + (band - 12) / 2 });
    }
    const h = bottom + (one ? 6 : 20) + (axisName && !one ? 14 : 0);
    if (axisName && !one) text(x1, h - 4, axisName, { anchor: 'end' });
    return done(Math.round(h), 'y');
  }

  // ---- everything else stands on a bottom axis ----
  if (axisName) {
    text(10, top + 9, fitText(axisName, 11, W - 20));
    top += 18;
  } else top += 4;
  const x0 = 10 + tickW + 8;
  const x1 = W - 12;
  const H = 180;
  const base = top + H;
  const Y = (v) => base - ((v - scale.from) / (scale.to - scale.from)) * H;
  for (const t of scale.ticks) {
    line(x0, Y(t), x1, Y(t), t === 0 ? ink.axis : ink.grid);
    text(x0 - 6, Y(t) + 4, scale.label(t), { anchor: 'end' });
  }

  if (doc.type === 'scatter') {
    const xs = shown.flatMap((s) => s.data.map((p) => p[0]));
    const sx = niceScale(Math.min(...xs), Math.max(...xs), Math.max(3, Math.floor((x1 - x0) / 60)));
    const X = (v) => x0 + 6 + ((v - sx.from) / (sx.to - sx.from)) * (x1 - x0 - 12);
    for (const t of sx.ticks) text(X(t), base + 15, sx.label(t), { anchor: 'middle' });
    shown.forEach((s, k) =>
      s.data.forEach(([x, y], i) => {
        out.push(`${SHAPES[k](r1(X(x)), r1(Y(y)), 4)} data-hit="${hits.length}" fill="${colour(k)}" stroke="${ink.bg}" stroke-width="1.5"/>`);
        hits.push({ i, s: k, x: X(x), y: Y(y) });
      }),
    );
    if (doc.x) text((x0 + x1) / 2, base + 31, doc.x, { anchor: 'middle' });
    return done(base + (doc.x ? 38 : 22), 'near');
  }

  const bars = doc.type === 'bar';
  const step = bars ? (x1 - x0) / n : n > 1 ? (x1 - x0 - 12) / (n - 1) : 0;
  const X = (i) => (bars ? x0 + step * (i + 0.5) : n > 1 ? x0 + 6 + step * i : (x0 + x1) / 2);
  // as many names as fit; the others are said on a tap
  const every = Math.max(1, Math.ceil((Math.min(longest, 90) + 8) / Math.max(step, 0.1)));
  for (let i = 0; i < n; i += every) {
    const l = fitText(doc.labels[i], 11, 90);
    const w = textWidth(l, 11) / 2;
    if (i && X(i) + w > W - 2 && every > 1) break;
    text(Math.max(4 + w, Math.min(X(i), W - 4 - w)), base + 15, l, { anchor: 'middle' });
  }
  for (let i = 0; i < n; i++) hits.push({ i, x: X(i), y: Math.min(...shown.map((s) => (s.data[i] == null ? base : Y(Math.max(s.data[i], scale.from))))) });

  if (bars) {
    const cols = doc.stacked ? 1 : shown.length;
    const thick = Math.max(1, Math.min(24, (step * 0.78 - (cols - 1) * 2) / cols));
    for (let i = 0; i < n; i++) {
      let up = 0;
      let down = 0;
      shown.forEach((s, k) => {
        const v = s.data[i];
        if (!v) return;
        const a = doc.stacked ? (v > 0 ? up : down) : 0;
        if (v > 0) up += v;
        else down += v;
        const left = X(i) - (cols * thick + (cols - 1) * 2) / 2 + (doc.stacked ? 0 : k * (thick + 2));
        const far = !doc.stacked || Math.abs(a + v - (v > 0 ? topSum(shown, i) : lowSum(shown, i))) < 1e-9;
        out.push(barPath(Y(a), Y(a + v), left, thick, colour(k), i, false, far, doc.stacked));
      });
    }
    // one series with room: its values on the bars
    if (shown.length === 1 && lo >= 0 && step > Math.max(...shown[0].data.map((v) => textWidth(fmtValue(v, doc.unit), 11))) + 6)
      shown[0].data.forEach((v, i) => v != null && text(X(i), Y(v) - 5, fmtValue(v, doc.unit), { anchor: 'middle', fill: ink.text }));
  } else {
    const sums = Array(n).fill(0);
    const drawn = shown.map((s) => s.data.map((v, i) => (v == null ? (doc.stacked ? [sums[i], sums[i]] : null) : doc.stacked ? [sums[i], (sums[i] += v)] : [0, v])));
    drawn.forEach((pts, k) => {
      // a missing value is a gap in the line, not a zero
      const runs = [];
      pts.forEach((p, i) => (p ? (pts[i - 1] ? runs.at(-1).push(i) : runs.push([i])) : null));
      for (const run of runs) {
        const d = run.map((i, j) => `${j ? 'L' : 'M'}${r1(X(i))} ${r1(Y(pts[i][1]))}`).join('');
        if (doc.type === 'area' && run.length > 1) out.push(`<path d="${d}${[...run].reverse().map((i) => `L${r1(X(i))} ${r1(Y(pts[i][0]))}`).join('')}Z" fill="${colour(k)}" fill-opacity="${doc.stacked ? 0.3 : 0.1}"/>`);
        if (run.length > 1) out.push(`<path d="${d}" fill="none" stroke="${colour(k)}" stroke-width="2" stroke-linejoin="round" stroke-linecap="round"/>`);
        else out.push(`<circle cx="${r1(X(run[0]))}" cy="${r1(Y(pts[run[0]][1]))}" r="4" fill="${colour(k)}"/>`);
      }
      const last = pts.findLastIndex((p) => p);
      if (last >= 0) out.push(`<circle cx="${r1(X(last))}" cy="${r1(Y(pts[last][1]))}" r="4" fill="${colour(k)}" stroke="${ink.bg}" stroke-width="2"/>`);
    });
  }
  if (doc.x) text((x0 + x1) / 2, base + 31, doc.x, { anchor: 'middle' });
  return done(base + (doc.x ? 38 : 22), 'x');
}
const topSum = (shown, i) => shown.reduce((a, s) => a + Math.max(0, s.data[i] || 0), 0);
const lowSum = (shown, i) => shown.reduce((a, s) => a + Math.min(0, s.data[i] || 0), 0);
/** One bar from a to b along its length: round at the far end only, with a small gap between the parts of a pile. */
function barPath(a, b, side, thick, fill, i, sideways, far, stacked) {
  const dir = Math.sign(b - a) || 1;
  let len = Math.max(1, Math.abs(b - a));
  if (stacked && !far && len > 3) len -= 2;
  const r = far ? Math.min(4, thick / 2, len) : 0;
  const s = r1(side);
  const t = r1(thick);
  const l = r1((len - r) * dir);
  const q = r1(r);
  const d = sideways
    ? `M${r1(a)} ${s}h${l}${q ? `q${r1(q * dir)} 0 ${r1(q * dir)} ${q}v${r1(t - 2 * q)}q0 ${q} ${r1(-q * dir)} ${q}` : `v${t}`}H${r1(a)}Z`
    : `M${s} ${r1(a)}v${l}${q ? `q0 ${r1(q * dir)} ${q} ${r1(q * dir)}h${r1(t - 2 * q)}q${q} 0 ${q} ${r1(-q * dir)}` : `h${t}`}V${r1(a)}Z`;
  return `<path data-hit="${i}" d="${d}" fill="${fill}"/>`;
}

/** The hit a tap at (x, y) means. */
export function hitAt(drawn, x, y) {
  let best = -1;
  if (drawn.pick === 'angle') {
    const { cx, cy, r } = drawn.pie;
    if (Math.hypot(x - cx, y - cy) > r + 12) return -1;
    const a = (Math.atan2(y - cy, x - cx) + Math.PI / 2 + Math.PI * 2) % (Math.PI * 2);
    return drawn.hits.findIndex((h) => a >= h.from && a < h.to);
  }
  let near = Infinity;
  drawn.hits.forEach((h, k) => {
    const d = drawn.pick === 'x' ? Math.abs(h.x - x) : drawn.pick === 'y' ? Math.abs(h.y - y) : Math.hypot(h.x - x, h.y - y);
    if (d < near) (near = d), (best = k);
  });
  return drawn.pick === 'near' && near > 40 ? -1 : best;
}

/** In exported text a ```chart block becomes the table of its numbers. */
export function expandChartBlocks(text) {
  return String(text ?? '').replace(/(^|\n)```chart[ \t]*\n([\s\S]*?)\n```[ \t]*(?=\n|$)/g, (all, lead, body) => {
    const r = parseChart(body);
    if (!r.ok) return all;
    const cell = (t) => String(t).replace(/\|/g, '\\|');
    const [head, ...rows] = chartTable(r.doc);
    return `${lead}${r.doc.title ? `**${r.doc.title}**\n\n` : ''}| ${head.map(cell).join(' | ')} |\n|${head.map(() => ' --- |').join('')}\n${rows.map((x) => `| ${x.map(cell).join(' | ')} |`).join('\n')}`;
  });
}
