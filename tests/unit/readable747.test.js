// Decision 747: a card's text as one readable line.
import { describe, it, expect } from 'vitest';
import { firstToSee, memberLine, personaLine, personaText, readable } from '../../src/readable.js';
import { cardSummary } from '../../src/cards.js';
import { groupBlock } from '../../src/group.js';

const page = '<div style="background:#111;color:red"><style>:root{--theme-a:#fff}\n.card>b{color:red}</style><h1>Avery</h1><p>A quiet <b>light</b>house keeper.</p><script>alert("x > y")</script></div>';

describe('readable text of a card field', () => {
  it('no tags, nothing from inside style and script, words apart where they were', () => {
    expect(readable(page)).toBe('Avery A quiet lighthouse keeper.');
    expect(readable('<STYLE type="a>b">x{}</Style >Hi<!-- note > --> there<br>you')).toBe('Hi there you');
    expect(readable('<div title="1 > 0">Text</div>')).toBe('Text');
    expect(readable('<svg><text>no</text></svg><title>no</title>yes')).toBe('yes');
  });
  it('a text cut off inside a tag, a style or a comment ends there', () => {
    for (const t of ['Avery <div style="background: url(', 'Avery <style>:root{--theme-a', 'Avery <!-- hidden', 'Avery <img', 'Avery <div']) expect(readable(t)).toBe('Avery');
    expect(readable('<div style="background:#111;--theme-')).toBe('');
  });
  it('entities, also a page written with them', () => {
    expect(readable('Tom &amp; Jo &#39;n&#x27; &hellip;&nbsp;caf&eacute; &madeup; &#xD800;')).toBe("Tom & Jo 'n' … café &madeup;");
    expect(readable('&lt;div style="x"&gt;&lt;style&gt;:root{a:b}&lt;/style&gt;Hello&lt;/div&gt;')).toBe('Hello');
  });
  it('what only looks like a tag stays', () => {
    for (const t of ['a < b', 'I <3 you', '1 < 2 and 3 > 2', 'x<y', 'a <b and more', '<me@home.example>', '5 << 6', 'end <']) expect(readable(t)).toBe(t);
  });
  it('pictures and the marks of Markdown', () => {
    expect(readable('![cover](https://x.example/a.png "t") # Hi\n## Avery\n> **Bold** and *soft*, `code`, snake_case_name, [site](https://x.example)')).toBe('Hi Avery Bold and soft, code, snake_case_name, site');
    expect(readable('![a](card-pic:0123456789abcdef)Hello')).toBe('Hello');
    expect(readable('```html\n<p>Inside</p>\n```')).toBe('Inside');
    expect(readable('Hi ![big](https://x.example/very')).toBe('Hi');
  });
  it('{{char}} and {{user}}, also written as tags; line breaks when asked for', () => {
    expect(readable('{{char}} greets <USER>. <BOT> waves.', { char: 'Avery', user: 'Alex' })).toBe('Avery greets Alex. Avery waves.');
    expect(readable('<p>One</p>\n\n\n<p>Two</p>', { lines: true })).toBe('One\n\nTwo');
    expect(readable('$& {{char}}', { char: '$&$1' })).toBe('$& $&$1');
  });
  it('no half characters at the cut, and nothing but strings', () => {
    expect(readable('a😀', { max: 2 })).toBe('a');
    for (const t of [null, undefined, 5, {}, ['<b>']]) expect(readable(t)).toBe('');
  });
  it('1 MB of anything hostile is quick', () => {
    const n = 1_000_000;
    for (const t of ['<', '<a', '<a ', '<a <', '<div x="', '<a "', '<style>', '</', '<!--', '<!-- -->', '<b></b>', '<b>', '&lt;', '&lt;a ', '&', '![', '![](', '[', '*a', '**', '_a ', '`', '# ', '> ', '-', '<p>&lt;p', "<a '", '<svg/>', '<x y ']) {
      const s = t.repeat(Math.ceil(n / t.length));
      const at = performance.now();
      readable(s, { max: 200 });
      readable(s, { max: 20000 });
      personaLine({ name: 'x', cardMode: true, description: s.slice(0, 80), card: { creator_notes: s, description: s } });
      expect(performance.now() - at, JSON.stringify(t)).toBeLessThan(1500);
    }
  }, 30000);
});

describe('the line under a name', () => {
  const card = { name: 'Avery', creator_notes: page, description: '{{char}} keeps the light.', tags: ['sea', 7], creator: 'ana' };
  it('a character imported before: the kept 80 characters of code are not shown, its notes are', () => {
    const old = page.replace(/\s+/g, ' ').trim().slice(0, 80);
    expect(personaLine({ name: 'Avery', cardMode: true, description: old, card })).toBe('Avery A quiet lighthouse keeper.');
  });
  it('words behind a long run of indents, <br> or pictures are found', () => {
    for (const before of ['<div>\n          '.repeat(60), '<br>'.repeat(3000), '![](https://files.example/a-long-name-for-a-picture-of-the-cape.png)\n'.repeat(40)]) expect(readable(before + 'Avery keeps the light.', { max: 90 })).toBe('Avery keeps the light.');
  });
  it('hostile text takes no time', () => {
    const at = performance.now();
    for (const s of ['<foo '.repeat(190000) + '>', '&lt;foo '.repeat(120000) + '>', 'card-pic: ' + '<img '.repeat(190000), 'card-pic:0123456789abcdef ' + '![ '.repeat(300000)]) for (const max of [90, 20000]) readable(s, { max });
    expect(performance.now() - at).toBeLessThan(2500); // (the first alone took over half a minute)
  });
  it('no text left: the next field; none at all: empty', () => {
    const only = { ...card, creator_notes: '<style>:root{}</style><div>  </div>***' };
    expect(personaLine({ name: 'Avery', cardMode: true, description: '<style>:root{--a', card: only })).toBe('Avery keeps the light.');
    expect(cardSummary(only)).toBe('Avery keeps the light.');
    expect(personaLine({ name: 'A', cardMode: true, description: '', card: { description: '<br>' } })).toBe('');
  });
  it('your own words win, and a change is seen', () => {
    const p = { name: 'Avery', cardMode: true, description: 'My keeper', card };
    expect(personaLine(p)).toBe('My keeper');
    p.description = 'Another line';
    expect(personaLine(p)).toBe('Another line');
    expect(personaLine({ name: 'Coder', prompt: 'You write code.' })).toBe('You write code.');
  });
  it('search finds the words, not the code; the card stays as it is', () => {
    const p = { name: 'Avery', cardMode: true, description: '', card: structuredClone(card) };
    expect(personaText(p)).toMatch(/lighthouse/);
    expect(personaText(p)).toMatch(/ana sea/);
    expect(personaText(p)).not.toMatch(/style|root|script|theme/);
    expect(p.card).toEqual(card);
  });
  it('the page of a character shows the first field with something in it', () => {
    expect(firstToSee(['<style>a{}</style>', 'Words'])).toBe('Words');
    expect(firstToSee(['<img src="https://x.example/a.png">', 'Words'])).toMatch(/^<img/);
    expect(firstToSee([undefined, ' '])).toBe('');
  });
  it('a group tells each member the words about the others, not the code of a card from before; all else as it stands', () => {
    const old = { id: 'a', name: 'Avery', cardMode: true, description: page.slice(0, 80), card: { name: 'Avery', creator_notes: page, description: 'A keeper.' } };
    const only = { id: 'c', name: 'Cleo', cardMode: true, description: '<style>:root{--theme-a:#fff}', card: { name: 'Cleo', creator_notes: '<style>:root{--theme-a:#fff}</style>', description: '{{char}} mends nets for {{user}}.' } };
    const me = { id: 'b', name: 'Bo' };
    const said = groupBlock(me, [me, old, only], 'A storm.');
    expect(said).toContain('- Avery – Avery A quiet lighthouse keeper.\n- Cleo – Cleo mends nets for {{user}}.');
    expect(said).not.toMatch(/style|theme/);
    // nothing else changes: a line of yours, marks, the old names, a persona that writes about tags
    for (const p of [{ cardMode: true, description: '**Shy** <BOT>, 5 < 6, <3 & more_' }, { description: 'Writes <canvas> pages &amp; more' }, { cardMode: true, description: '' }, {}]) expect(memberLine({ name: 'X', card: {}, ...p }, p.description)).toBe(p.description || '');
    const plain = (d) => groupBlock(me, [me, { id: 'x', name: 'Xi', ...(d ? { description: d } : {}) }], '');
    expect(plain('Mends *nets*')).toContain('- Xi – Mends *nets*');
    expect(plain('')).toContain('- Xi\n'.trimEnd());
    expect(plain('')).not.toContain('Xi –');
  });
});
