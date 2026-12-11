import { describe, it, expect } from 'vitest';
import { isRichHtml, scopeCss } from '../../src/richhtml.js';

describe('HTML-styled text', () => {
  it('detects designed HTML but not Markdown with a stray tag', () => {
    expect(isRichHtml('<div style="color:red"><h1>Vega</h1></div>')).toBe(true);
    expect(isRichHtml('<style>.a{color:red}</style>*hello*')).toBe(true);
    expect(isRichHtml('She *smiles* and says <b>hi</b>.')).toBe(false);
    expect(isRichHtml('')).toBe(false);
    // a report that mentions `<style>` in inline code or shows html in a fence is markdown, not html
    expect(isRichHtml('| inline `<style>` blank | captured |\n|---|---|')).toBe(false);
    expect(isRichHtml('````markdown\n# Report\n| inline `<style>` | x |\n````')).toBe(false);
    expect(isRichHtml('Here:\n```html\n<style>a{}</style><div>x</div>\n```\nDone.')).toBe(false);
    expect(isRichHtml('<div><h1>x</h1></div>\n<style>h1{color:red}</style>')).toBe(true);
    expect(isRichHtml('<style>.a{color:red}</style><div class="a">hi</div>')).toBe(true);
  });
  it('scopes a card stylesheet to its own wrapper and drops anything external or page-wide', () => {
    const css = '@import url(https://evil.test/x.css); body { background: red; } .box, h1 { color: blue; position: fixed; background: url(https://evil.test/a.png) } @media (max-width: 600px) { .box { color: green } } .x { color: pink }';
    const out = scopeCss(css, '[data-rich="r1"]');
    expect(out).not.toContain('@import');
    expect(out).not.toContain('evil.test');
    expect(out).not.toContain('@media');
    expect(out).not.toContain('fixed');
    expect(out).toContain('[data-rich="r1"] .box');
    expect(out).toContain('[data-rich="r1"] h1');
    expect(out).toContain('[data-rich="r1"] .x{ color: pink }');
    expect(out).not.toMatch(/(^|\})\s*body/); // "body" is not allowed to restyle the page
  });
});

// decision 419: a designed card page pasted inside an html code fence is the page, not code
describe('unfenceHtml', () => {
  it('a page wrapped whole in ```html … ``` (or with the HTML on the fence line) gives its HTML', async () => {
    const { unfenceHtml } = await import('../../src/richhtml.js');
    const page = '<div><style>@import url("//fonts.googleapis.com/x"); .a{color:red}</style>\n\n  <div style="color: #8FB8FF">Hi</div>\n</div>';
    expect(unfenceHtml('```html\n' + page + '\n```')).toBe(page);
    expect(unfenceHtml('```html ' + page + '\n```\n')).toBe(page);
    expect(unfenceHtml('~~~HTML\n' + page)).toBe(page); // not closed: to the end
  });
  it('anything else stays as it is: real code, text around the fence, another language, plain text', async () => {
    const { unfenceHtml } = await import('../../src/richhtml.js');
    const page = '<div><p>Hi</p></div>';
    expect(unfenceHtml('```html\n<b>bold</b> is how you write bold\n```')).toBe('```html\n<b>bold</b> is how you write bold\n```');
    expect(unfenceHtml('```html\n' + page + '\n```\nMore text after.')).toBe('```html\n' + page + '\n```\nMore text after.');
    expect(unfenceHtml('Intro\n```html\n' + page + '\n```')).toBe('Intro\n```html\n' + page + '\n```');
    expect(unfenceHtml('```js\n' + page + '\n```')).toBe('```js\n' + page + '\n```');
    expect(unfenceHtml('Just a card.')).toBe('Just a card.');
  });
});

describe('scopeCss and @import', () => {
  it('an @import statement goes, and the rule after it stays', () => {
    expect(scopeCss('@import url("//fonts.googleapis.com/css2?family=Inter"); .a { color: red }', '[x]')).toBe('[x] .a{ color: red }');
  });
});
