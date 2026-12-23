// What a reply (or a card's text) may bring into the app's own page (decision 605). Node has no DOM, so DOMPurify is a
// stand-in that notes how it was asked; the real thing is in tests/e2e/mods605.spec.js.
import { describe, it, expect, vi } from 'vitest';

const pure = vi.hoisted(() => ({ hooks: {}, calls: [] }));
vi.mock('dompurify', () => ({
  default: {
    addHook: (name, fn) => (pure.hooks[name] = fn),
    sanitize: (html, config = {}) => {
      const a = { attrName: 'id', attrValue: 'mi-perms' };
      pure.hooks.uponSanitizeAttribute?.({}, a);
      pure.calls.push({ html, config, id: a.attrValue });
      return html;
    },
  },
}));
import { replyHtml } from '../../src/markdown.js';
import { ownIds, plainCss, scopeCss } from '../../src/richhtml.js';
import { webAddress, webAddresses } from '../../src/webpics.js';

const asked = (text) => {
  pure.calls.length = 0;
  replyHtml(text);
  return pure.calls[0];
};

describe('what a reply never has', () => {
  it('a <style> that is not closed (yet) and a form are not let through in a plain reply', () => {
    for (const text of ['Here you go.\n\n<style>\nbody{display:none}', 'Tap:\n\n<form method="post" action="https://evil.example/x"><button>Continue</button></form>']) {
      const c = asked(text);
      expect(c.config.FORBID_TAGS).toEqual(expect.arrayContaining(['style', 'form', 'button', 'textarea', 'select']));
    }
    expect(asked('- [ ] milk').config.FORBID_TAGS).not.toContain('input'); // the boxes of a task list
  });
  it('a designed page is still one, with the same closed list', () => {
    const c = asked('<div id="top"><style>#top { color: red }</style>Hi</div>');
    expect(c.config.FORBID_TAGS).toEqual(expect.arrayContaining(['style', 'form', 'input', 'button']));
    expect(replyHtml('<div id="top"><style>#top { color: red }</style>Hi</div>')).toContain('#in-reply-top{ color: red }');
  });
  it('its ids are its own, in both; what is cleaned for others (mermaid) keeps its ids', () => {
    expect(asked('text <ul id="mi-perms"></ul>').id).toBe('in-reply-mi-perms');
    expect(asked('<div><p id="mi-perms">x</p></div>').id).toBe('in-reply-mi-perms');
    const a = { attrName: 'id', attrValue: 'mmd1' };
    pure.hooks.uponSanitizeAttribute({}, a);
    expect(a.attrValue).toBe('mmd1');
  });
});

describe('ids of a reply and what points at them', () => {
  it('both get the prefix, so a card still finds its own', () => {
    expect(ownIds('id', 'input')).toBe('in-reply-input');
    expect(ownIds('for', 'pref-bypass-default')).toBe('in-reply-pref-bypass-default');
    expect(ownIds('aria-labelledby', 'a  b')).toBe('in-reply-a  in-reply-b');
    expect(ownIds('href', '#part')).toBe('#in-reply-part');
    expect(ownIds('xlink:href', '#shape')).toBe('#in-reply-shape');
    expect(ownIds('fill', 'url(#g)')).toBe('url(#in-reply-g)');
    expect(ownIds('filter', "url( '#g' )")).toBe("url('#in-reply-g' )");
  });
  it('nothing else is changed', () => {
    for (const [k, v] of [['href', 'https://a.example/x#part'], ['href', '#'], ['class', 'id'], ['src', 'https://a.example/i.png'], ['fill', '#fff'], ['alt', 'no. #1']]) expect(ownIds(k, v)).toBe(v);
  });
  it('the card\'s <style>: ids in selectors, not colours', () => {
    const out = scopeCss('#box, a[href="#tab"], [id^="t"] .x { color: #fff; border: 1px solid #abc123 }', '[r]');
    expect(out).toBe('[r] #in-reply-box,[r] a[href="#in-reply-tab"],[r] [id^="in-reply-t"] .x{ color: #fff; border: 1px solid #abc123 }');
  });
});

describe('addresses in a card\'s style', () => {
  it('an escaped url() and image-set() load nothing either', () => {
    for (const css of ['.a{background:\\75rl(https://evil.example/x.png)}', '.a{background:\\000075 rl(https://evil.example/x.png)}', '.a{background:u\\rl(https://evil.example/x.png)}']) expect(scopeCss(css, '[r]')).not.toContain('evil.example');
    expect(scopeCss('.a{background:image-set("https://evil.example/x.png" 1x)}', '[r]')).not.toContain('image-set');
    expect(scopeCss('.a{background:image\\2dset("https://evil.example/x.png" 1x)}', '[r]')).not.toMatch(/image(-|\\2d)set/);
    expect(scopeCss('.a{position:\\66ixed}', '[r]')).toContain('position:relative');
  });
  it('other escapes stay as written', () => {
    expect(plainCss('content:"\\201C \\f0a1"; .\\31 0px')).toBe('content:"\\201C \\f0a1"; .\\31 0px');
  });
});

describe('pictures from the web', () => {
  const base = 'https://localhost/';
  it('an address on another site, however it is written', () => {
    expect(webAddress('https://a.example/p.png?d=1', base)).toBe('https://a.example/p.png?d=1');
    for (const s of ['//a.example/p.png', '\\\\a.example\\p.png', ' ht\ntps://a.example/p.png']) expect(webAddress(s, base)).toBe('https://a.example/p.png');
    for (const s of ['', null, 'p.png', '/p.png', 'https://localhost/p.png', 'data:image/png;base64,AAAA', 'blob:https://localhost/1', 'https://']) expect(webAddress(s, base)).toBe('');
  });
  it('srcset is read as well, each address once', () => {
    expect(webAddresses(['p.png', 'p.png 1x,https://a.example/2.png 2x, //b.example/3.png 3x', 'https://a.example/2.png', null], base)).toEqual(['https://a.example/2.png', 'https://b.example/3.png']);
    expect(webAddresses(['data:image/png;base64,iVBORw0KGgo='], base)).toEqual([]);
  });
});
