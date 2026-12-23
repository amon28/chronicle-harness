// The ```chart block (decision 616): what is read, what is refused, and that nothing in it can become markup.
import { describe, expect, it } from 'vitest';
import { chartReadout, chartSvg, chartTable, expandChartBlocks, fmtValue, hitAt, legendOf, niceScale, parseChart, pieParts } from '../../src/chartblock.js';

const doc = (d) => {
  const r = parseChart(typeof d === 'string' ? d : JSON.stringify(d));
  expect(r.error).toBeUndefined();
  return r.doc;
};
const why = (d) => parseChart(typeof d === 'string' ? d : JSON.stringify(d)).error;
const TWO = { type: 'line', title: 'Trips', unit: 'km', labels: ['Mon', 'Tue', 'Wed'], series: [{ name: 'Alex', data: [3, null, 5] }, { name: 'Others', data: [1, 2, '4.5'] }] };

describe('reading a chart', () => {
  it('takes the form the model is told', () => {
    const d = doc(TWO);
    expect(d).toMatchObject({ type: 'line', title: 'Trips', unit: 'km', labels: ['Mon', 'Tue', 'Wed'] });
    expect(d.series[1].data).toEqual([1, 2, 4.5]);
  });
  it("takes Chart.js's form, one bare list, label/value pairs and a comma too many", () => {
    expect(doc({ type: 'doughnut', data: { labels: ['a', 'b'], datasets: [{ label: 'x', data: [1, 2] }] } })).toMatchObject({ type: 'pie', labels: ['a', 'b'] });
    expect(doc({ type: 'bar', labels: ['a', 'b'], data: [1, 2] }).series[0].data).toEqual([1, 2]);
    expect(doc({ type: 'bar', labels: ['a', 'b'], series: [1, 2] }).series[0].data).toEqual([1, 2]);
    expect(doc({ type: 'bar', data: [{ label: 'a', value: 1 }, { label: 'b', value: 2 }] })).toMatchObject({ labels: ['a', 'b'] });
    expect(doc('{"type":"bar","labels":["a","b"],"data":[1,2,],}').series[0].data).toEqual([1, 2]);
    expect(doc({ type: 'bar', labels: ['a'], data: ['1,200 €'] }).series[0].data).toEqual([1200]);
    expect(doc({ type: 'scatter', series: [{ name: 'p', data: [[1, 2], { x: 3, y: 4 }] }] }).series[0].data).toEqual([[1, 2], [3, 4]]);
  });
  it('says shortly why it cannot be drawn', () => {
    expect(why('')).toBe('it is empty');
    expect(why('{"type":"bar","labels":["a"')).toBe('its JSON is not finished');
    expect(why('{type: bar}')).toBe('its JSON has a mistake in it');
    expect(why({ type: 'radar', data: [1] })).toContain('"radar"');
    expect(why({ type: 'bar', labels: ['a'] })).toContain('no numbers');
    expect(why({ type: 'bar', series: [{ name: 'Sales', data: [1, 'many'] }] })).toBe('Sales, value 2 is not a number');
    expect(why({ type: 'pie', data: [3, -1] })).toContain('below zero');
    expect(why({ type: 'pie', data: [0, 0] })).toContain('zero');
    expect(why({ type: 'scatter', series: [{ data: [['a', 2]] }] })).toContain('pair of numbers');
  });
});

describe('drawing it', () => {
  const kinds = [TWO, { ...TWO, type: 'area', stacked: true }, { ...TWO, type: 'bar' }, { ...TWO, type: 'bar', stacked: true }, { ...TWO, type: 'bar', horizontal: true }, { type: 'pie', labels: ['a', 'b'], data: [1, 3] }, { type: 'scatter', series: [{ name: 'p', data: [[1, 2], [3, 4]] }] }, { type: 'bar', labels: ['one'], data: [0] }, { type: 'line', labels: ['one'], data: [5] }, { type: 'pie', labels: ['all'], data: [5] }, { type: 'bar', labels: ['a', 'b'], data: [-3, 4] }];
  it('draws every kind, light and dark, with no broken numbers in it', () => {
    for (const k of kinds)
      for (const dark of [false, true])
        for (const width of [100, 340, 640]) {
          const d = chartSvg(doc(k), { width, dark, whole: true });
          expect(d.svg).not.toMatch(/NaN|undefined|Infinity/);
          expect(d.height).toBeGreaterThan(20);
          expect(d.hits.length).toBeGreaterThan(0);
        }
  });
  it('lets nothing the model wrote become markup', () => {
    const bad = '<script>alert(1)</script>"><img onerror=x>';
    for (const type of ['bar', 'line', 'pie', 'scatter']) {
      const { svg } = chartSvg(doc({ type, title: bad, unit: '<b>"', x: bad, y: bad, labels: [bad, 'b'], series: [{ name: bad, data: type === 'scatter' ? [[1, 2]] : [1, 2] }, { name: bad, data: type === 'scatter' ? [[1, 2]] : [1, 2] }] }), { whole: true });
      expect(svg).not.toMatch(/<(script|img|b)\b/);
      expect(svg.match(/</g).length).toBe(svg.match(/>/g).length);
    }
  });
  it('starts bars at zero, and a line far from zero where it is', () => {
    expect(niceScale(0, 97, 4)).toMatchObject({ from: 0, to: 100, ticks: [0, 25, 50, 75, 100] });
    expect(chartSvg(doc({ type: 'bar', labels: ['a', 'b'], data: [980, 1000] })).svg).toContain('>0<');
    expect(chartSvg(doc({ type: 'line', labels: ['a', 'b'], data: [980, 1000] })).svg).not.toContain('>0<');
    expect(niceScale(5, 5).ticks.length).toBeGreaterThan(1);
  });
  it('lays bars down when their names are long', () => {
    expect(chartSvg(doc({ type: 'bar', labels: ['A very long product name', 'Another long product name', 'And a third long name'], data: [1, 2, 3] })).pick).toBe('y');
    expect(chartSvg(doc({ type: 'bar', labels: ['a', 'b', 'c'], data: [1, 2, 3] })).pick).toBe('x');
  });
  it('puts the small parts of a pie together, and never a ninth colour', () => {
    const p = pieParts(doc({ type: 'pie', labels: [...'abcdefgh'], data: [8, 7, 6, 5, 4, 3, 2, 1] }));
    expect(p).toHaveLength(6);
    expect(p.at(-1)).toMatchObject({ label: 'Other (3)', value: 6 });
    const many = doc({ type: 'line', labels: ['a', 'b'], series: Array.from({ length: 11 }, (_, i) => ({ name: `s${i}`, data: [i, i] })) });
    expect(legendOf(many)).toHaveLength(8);
    expect(new Set(legendOf(many).map((l) => l.colour)).size).toBe(8);
    expect(chartTable(many)[0]).toHaveLength(12); // all of them in the table
  });
});

describe('the values', () => {
  it('a tap finds the nearest one and says every series there', () => {
    const d = doc(TWO);
    const drawn = chartSvg(d, { width: 340 });
    const k = hitAt(drawn, drawn.hits[2].x - 5, 10);
    expect(k).toBe(2);
    expect(chartReadout(d, drawn.hits[k])).toMatchObject({ head: 'Wed', rows: [{ name: 'Alex', value: '5 km' }, { name: 'Others', value: '4.5 km' }] });
    expect(chartReadout(d, drawn.hits[1]).rows[0].value).toBe('–');
  });
  it('a tap on a pie finds the part, beside it nothing', () => {
    const d = doc({ type: 'pie', labels: ['a', 'b'], data: [1, 3] });
    const drawn = chartSvg(d, { width: 340 });
    const { cx, cy, r } = drawn.pie;
    expect(hitAt(drawn, cx + 5, cy - r + 5)).toBe(0); // the biggest part begins at the top, clockwise
    expect(chartReadout(d, drawn.hits[0])).toMatchObject({ head: 'b', rows: [{ value: '3 · 75%' }] });
    expect(hitAt(drawn, cx - 5, cy - r + 5)).toBe(1);
    expect(hitAt(drawn, 2, 2)).toBe(-1);
  });
  it('writes units where people do', () => {
    expect([fmtValue(12, '$'), fmtValue(-12, '$'), fmtValue(1234.5, '€'), fmtValue(40, '%'), fmtValue(null, '%'), fmtValue(0.0012, '')]).toEqual(['$12', '-$12', '1,234.5 €', '40%', '–', '0.0012']);
  });
  it('is a table in an exported chat; a broken one stays as it is', () => {
    const md = `Here:\n\n\`\`\`chart\n${JSON.stringify(TWO)}\n\`\`\`\n\nDone.`;
    expect(expandChartBlocks(md)).toBe('Here:\n\n**Trips**\n\n|  | Alex | Others |\n| --- | --- | --- |\n| Mon | 3 km | 1 km |\n| Tue | – | 2 km |\n| Wed | 5 km | 4.5 km |\n\nDone.');
    expect(expandChartBlocks('```chart\n{oops\n```')).toBe('```chart\n{oops\n```');
  });
});
