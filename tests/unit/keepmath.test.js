import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import hljs from 'highlight.js/lib/common';
import katex from 'katex';
import { colouredCode, drawnMath, hydrateRich, lastUsed, markdownHtml } from '../../src/markdown.js';

const draw = vi.spyOn(katex, 'renderToString');
const colour = vi.spyOn(hljs, 'highlight');
const guess = vi.spyOn(hljs, 'highlightAuto');
const kept = new Map();
beforeEach(() => {
  kept.clear();
  globalThis.localStorage = { getItem: (k) => kept.get(k) ?? null, setItem: (k, v) => kept.set(k, v) };
  for (const f of [draw, colour, guess]) f.mockClear();
});
afterEach(() => delete globalThis.localStorage);

/** What hydrateRich sees of a page: the formulas in it. */
const formula = (tex, block) => ({ dataset: { tex }, innerHTML: '', classList: { contains: (c) => block && c === 'math-block' } });
const page = (...maths) => ({ querySelectorAll: (q) => (q.startsWith('.math') ? maths.filter((m) => !m.dataset.done) : []) });
const drawnAs = (tex, displayMode) => katex.renderToString(tex, { displayMode, throwOnError: false, strict: 'ignore' });
const span = (attr) => `<span class="math" data-tex="${attr}">${attr.replaceAll('&quot;', '"')}</span>`;

describe('formulas already drawn are put into the HTML', () => {
  it('nothing happens before KaTeX is loaded', () => {
    expect(drawnMath(span('x'), 20)).toBe(span('x'));
    expect(draw).not.toHaveBeenCalled();
  });
  it('a formula drawn on the page is in the next HTML, without KaTeX running again', async () => {
    const m = formula('a_1 < \\text{"b"} \\& c');
    await hydrateRich(page(m));
    expect(draw).toHaveBeenCalledTimes(1);
    expect(m.innerHTML).toContain('class="katex"');
    const at = 'a_1 &lt; \\text{&quot;b&quot;} \\&amp; c';
    expect(drawnMath(`<p>so ${span(at)}.</p>`)).toBe(`<p>so <span class="math" data-tex="${at}" data-done="1">${m.innerHTML}</span>.</p>`);
    // a browser from before 2025 leaves < in an attribute as it is
    expect(drawnMath('<span class="math" data-tex="a_1 < \\text{&quot;b&quot;} \\&amp; c">a</span>')).toContain('data-done="1"');
    expect(draw).toHaveBeenCalledTimes(1);
  });
  it('display and inline maths are kept apart', async () => {
    await hydrateRich(page(formula('\\sum_i i')));
    const block = '<div class="math math-block" data-tex="\\sum_i i">\\sum_i i</div>';
    expect(drawnMath(block)).toBe(block);
    expect(drawnMath(block, 1)).toBe(`<div class="math math-block" data-tex="\\sum_i i" data-done="1">${drawnAs('\\sum_i i', true)}</div>`);
  });
  it('only so many new ones are drawn at once, the rest wait', () => {
    const html = Array.from({ length: 5 }, (_, i) => span(`n_{${i}}`)).join(' ');
    expect(drawnMath(html, 0)).toBe(html);
    expect(drawnMath(html, 2).match(/data-done/g)).toHaveLength(2);
    expect(drawnMath(html, 2).match(/data-done/g)).toHaveLength(4);
    expect(drawnMath(html, 2).match(/data-done/g)).toHaveLength(5);
    expect(draw).toHaveBeenCalledTimes(5);
  });
  it('finds the formulas as markdownHtml writes them, and none in code', () => {
    const html = drawnMath(markdownHtml('Let $q^2$ be.\n\n$$q+1$$\n\n`<span class="math" data-tex="q">q</span>`'), 9);
    expect(html.match(/data-done="1"/g)).toHaveLength(2);
    expect(html).toContain('<code>&lt;span class=&quot;math&quot;');
  });
  it('one KaTeX fails on keeps its text', () => {
    draw.mockImplementationOnce(() => { throw new Error('too deep'); });
    expect(drawnMath(span('boom'), 1)).toBe(span('boom'));
  });
  it('an element with the class but no formula stays as it is', async () => {
    await hydrateRich(page(formula('undefined')));
    const m = formula(undefined);
    await hydrateRich(page(m));
    expect(m.innerHTML).toBe('');
  });
  it('switched off: the HTML is not touched and KaTeX runs each time', async () => {
    kept.set('speed:keep-math', '0');
    await hydrateRich(page(formula('z^9'), formula('z^9')));
    expect(draw).toHaveBeenCalledTimes(2);
    expect(drawnMath(span('z^9'), 20)).toBe(span('z^9'));
  });
});

describe('coloured code is remembered', () => {
  it('the same text in the same language is coloured once', () => {
    const a = colouredCode('const a = 1;', 'js', false);
    expect(a.html).toContain('hljs-keyword');
    expect(a.name).toBe('javascript');
    expect(colouredCode('const a = 1;', 'javascript', true)).toEqual(a);
    expect(colour).toHaveBeenCalledTimes(1);
    expect(colouredCode('const a = 1;', 'ts', false).name).toBe('typescript');
    expect(colouredCode('const a = 2;', 'js', false).html).toContain('2');
    expect(colour).toHaveBeenCalledTimes(3);
    expect(colouredCode('const a = 1;', 'js', false).html).toBe(hljs.highlight('const a = 1;', { language: 'javascript', ignoreIllegals: true }).value);
  });
  it('a guessed language is guessed once, also when nothing fits; never while a reply is written', () => {
    const py = 'def f(x):\n    return [i for i in range(x) if i % 2]\n\nclass A:\n    pass\n';
    expect(colouredCode(py, '', false)).toBe(null);
    expect(guess).not.toHaveBeenCalled();
    expect(colouredCode(py, '', true)).toEqual(colouredCode(py, '', true));
    expect(guess).toHaveBeenCalledTimes(1);
    expect(colouredCode('hm', '', true)).toBe(null);
    expect(colouredCode('hm', '', true)).toBe(null);
    expect(guess).toHaveBeenCalledTimes(2);
  });
  it('an unknown language stays plain', () => expect(colouredCode('x', 'nolang', true)).toBe(null));
});

describe('lastUsed', () => {
  it('drops the ones not used for longest, by number and by size', () => {
    const m = lastUsed(3, 100);
    for (const k of 'abc') m.set(k, { html: k });
    m.get('a');
    m.set('d', null);
    expect(['a', 'b', 'c', 'd'].map((k) => m.get(k) !== undefined)).toEqual([true, false, true, true]);
    m.set('big', { html: 'x'.repeat(97) });
    expect(m.count).toBe(1);
    m.set('huge', { html: 'x'.repeat(200) });
    expect(m.count).toBe(0);
    m.set('a', { html: 'x'.repeat(60) });
    m.set('a', { html: 'x'.repeat(60) }); // the same key again is counted once
    m.set('b', { html: 'x'.repeat(30) });
    expect(m.count).toBe(2);
  });
});
