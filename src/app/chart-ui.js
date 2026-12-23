// The ```chart block in a reply, drawn (decision 616): the chart with its names, the values where you tap, the same
// numbers as a table, and "Save as picture". The drawing itself is SVG made by chartblock.js from checked numbers.
import { darkMode, richBlocks } from '../markdown.js';
import { chartReadout, chartSvg, chartTable, drawnSeries, hitAt, legendMark, legendOf, parseChart } from '../chartblock.js';
import { el, toast } from './core.js';
import { saveBytes } from './extras.js';

const live = new Set(); // charts on screen: drawn again when the theme changes
const redraw = () => {
  for (const c of [...live]) (c.root.isConnected ? c.draw() : live.delete(c));
};
new MutationObserver(redraw).observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
matchMedia('(prefers-color-scheme: dark)').addEventListener?.('change', redraw);

/** SVG text from chartblock.js as a node. */
function svgNode(text, cls) {
  const n = document.importNode(new DOMParser().parseFromString(text, 'image/svg+xml').documentElement, true);
  n.setAttribute('class', cls);
  return n;
}

/** The chart as a PNG file, three times as sharp as the screen's points, on the background of the theme you see. */
async function chartPng(doc, width) {
  const d = chartSvg(doc, { width: Math.max(360, width), dark: darkMode(), whole: true });
  const img = new Image();
  img.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(d.svg)}`;
  await img.decode();
  const c = document.createElement('canvas');
  c.width = d.width * 3;
  c.height = d.height * 3;
  c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
  const blob = await new Promise((r) => c.toBlob(r, 'image/png'));
  if (!blob) throw new Error('the picture could not be made');
  return new Uint8Array(await blob.arrayBuffer());
}

function buildChart(doc) {
  const root = el('div', 'chart-card no-icons');
  if (doc.title) root.append(el('div', 'chart-title', doc.title));
  const legend = el('div', 'chart-legend');
  const plot = el('div', 'chart-plot');
  plot.tabIndex = 0;
  plot.setAttribute('role', 'img');
  const table = el('div', 'chart-table');
  table.hidden = true;
  const tip = el('div', 'chart-tip');
  tip.hidden = true;
  tip.setAttribute('aria-live', 'polite');
  root.append(legend, plot, table);

  let drawn = null;
  let w = 0;
  let at = -1; // the value shown
  const draw = () => {
    const cw = Math.round(plot.clientWidth);
    if (cw) w = cw; // 0 while the table shows, or before it is laid out
    if (!w) return;
    const dark = darkMode();
    drawn = chartSvg(doc, { width: w, dark });
    plot.replaceChildren(svgNode(drawn.svg, 'chart-svg'), tip);
    legend.replaceChildren(
      ...legendOf(doc, dark).map((l) => {
        const s = el('span', 'chart-name');
        s.append(svgNode(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 12 12" stroke="none">${legendMark(l)}</svg>`, 'chart-key'), l.name);
        if (l.value) s.append(' ', el('span', 'dim', l.value));
        return s;
      }),
    );
    show(at);
  };
  function show(k) {
    at = k;
    const hit = drawn?.hits[k];
    tip.hidden = !hit;
    plot.querySelector('.chart-cross')?.remove();
    for (const m of plot.querySelectorAll('[data-hit]')) m.setAttribute('opacity', !hit || Number(m.dataset.hit) === (drawn.pick === 'near' ? k : hit.i) ? 1 : 0.35);
    if (!hit) return;
    const r = chartReadout(doc, hit, darkMode());
    tip.replaceChildren(...(r.head ? [el('b', null, r.head)] : []));
    for (const x of r.rows) {
      const row = el('div');
      if (x.colour) row.append(Object.assign(el('i'), { style: `background:${x.colour}` }));
      row.append(...(x.name ? [`${x.name} `] : []), el('strong', null, x.value));
      tip.append(row);
    }
    if (drawn.pick === 'x' && doc.type !== 'bar') {
      const c = el('div', 'chart-cross');
      c.style.left = `${hit.x}px`;
      plot.append(c);
    }
    // beside the finger, never under it: on the other half
    tip.classList.toggle('left', hit.x > w / 2);
  }

  const pick = (e) => {
    if (!drawn) return -1;
    const b = plot.getBoundingClientRect();
    return hitAt(drawn, e.clientX - b.left, e.clientY - b.top);
  };
  plot.addEventListener('click', (e) => {
    const k = pick(e);
    show(k === at && e.pointerType !== 'mouse' ? -1 : k); // the same place again: away with it
  });
  plot.addEventListener('pointermove', (e) => {
    // a mouse shows them as it passes; a finger while it moves sideways (up and down still scrolls the chat)
    if (e.pointerType === 'mouse' || e.buttons) show(pick(e));
  });
  plot.addEventListener('pointerleave', (e) => e.pointerType === 'mouse' && show(-1));
  plot.addEventListener('keydown', (e) => {
    const by = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[e.key];
    if (e.key === 'Escape' && at >= 0) (e.stopPropagation(), show(-1));
    if (!by || !drawn) return;
    e.preventDefault();
    show(at < 0 ? (by > 0 ? 0 : drawn.hits.length - 1) : (at + by + drawn.hits.length) % drawn.hits.length);
  });

  const rows = chartTable(doc);
  const what = { bar: 'Bar', line: 'Line', area: 'Area', pie: 'Pie', scatter: 'Dot' }[doc.type];
  plot.setAttribute('aria-label', `${what} chart${doc.title ? `: ${doc.title}` : ''}. ${rows.length - 1} rows of numbers, also as a table.`);
  const fillTable = () => {
    const t = el('table');
    rows.forEach((r, i) => {
      const tr = el('tr');
      r.forEach((x, k) => tr.append(el(i && k ? 'td' : 'th', null, x)));
      t.append(tr);
    });
    table.replaceChildren(t);
  };

  const foot = el('div', 'chart-foot');
  const missing = doc.series.length - (doc.type === 'pie' ? 1 : drawnSeries(doc).length);
  const notes = [missing > 0 ? `${missing} more in the table` : '', doc.left ? `${doc.left} more not shown` : ''].filter(Boolean).join(' · ');
  const swap = el('button', 'map-act', 'Table');
  swap.type = 'button';
  swap.onclick = () => {
    if (table.hidden && !table.firstChild) fillTable();
    table.hidden = !table.hidden;
    plot.hidden = legend.hidden = !table.hidden;
    swap.textContent = table.hidden ? 'Table' : 'Chart';
  };
  const save = el('button', 'map-act', 'Save as picture');
  save.type = 'button';
  save.onclick = async () => {
    save.disabled = true;
    try {
      await saveBytes(`${doc.title.replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-|-$/g, '').slice(0, 50) || 'chart'}.png`, await chartPng(doc, w));
    } catch (e) {
      toast(`Could not save the picture: ${String(e?.message || e).slice(0, 120)}`, 4000);
    } finally {
      save.disabled = false;
    }
  };
  foot.append(swap, save);
  if (notes) foot.append(el('span', 'dim', notes));
  root.append(foot);

  live.add({ root, draw });
  if (globalThis.ResizeObserver) new ResizeObserver(() => Math.round(plot.clientWidth) !== w && draw()).observe(plot);
  else requestAnimationFrame(draw);
  return root;
}

/** markdown.js calls this for every finished ```chart block in the chat. */
richBlocks.own.chart = (wrap, text) => {
  if (wrap.querySelector(':scope > .chart-card')) return void wrap.classList.add('diagram'); // the theme changed: it redraws itself
  wrap.querySelector(':scope > .map-error')?.remove();
  const r = parseChart(text);
  if (!r.ok) return void wrap.append(el('div', 'map-error', `This chart could not be drawn: ${r.error}.`));
  wrap.insertBefore(buildChart(r.doc), wrap.querySelector('pre'));
  wrap.classList.add('diagram');
};
