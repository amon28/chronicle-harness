import { describe, it, expect } from 'vitest';
import { boxAround, dropEmpty, openFence, fenceAt } from '../../src/app/fence.js';
import { fenceBlocks, plainFences } from '../../src/userfence.js';

describe('code fence in the message box', () => {
  it('Enter after ```md adds the closing fence and a free line below it', () => {
    const r = openFence('```md', 5);
    expect(r.text).toBe('```md\n\n```\n');
    expect(r.caret).toBe(6); // on the empty line inside the box
  });
  it('works mid-message and keeps what comes after', () => {
    const r = openFence('look:\n```js', 11);
    expect(r.text).toBe('look:\n```js\n\n```\n');
    const r2 = openFence('```py\nlater', 5);
    expect(r2.text).toBe('```py\n\n```\nlater');
  });
  it('does nothing on other lines, on a closing fence, or when the box is already closed below', () => {
    expect(openFence('hello', 5)).toBeNull();
    expect(openFence('```md\ncode\n```', 14)).toBeNull(); // this fence closes the open box
    expect(openFence('```md\n```', 5)).toEqual({ text: '```md\n\n```', caret: 6 });
  });
});

describe('is the caret inside a code box', () => {
  it('inside a closed box, in an unclosed one, and outside', () => {
    const t = 'hi\n```js\nlet a;\n```\nafter';
    expect(fenceAt(t, 14)).toMatchObject({ lang: 'js' });
    expect(fenceAt(t, 2)).toBeNull();
    expect(fenceAt(t, t.length)).toBeNull();
    expect(fenceAt('```\nopen', 9)).toMatchObject({ close: -1 });
  });
});

describe('``` behind other words (decision 623)', () => {
  it('Enter puts the box on lines of its own; the words before it stay as they are', () => {
    const r = openFence('look at this ```js', 18);
    expect(r).toEqual({ text: 'look at this\n```js\n\n```\n', caret: 'look at this\n```js\n'.length });
    expect(openFence('- item\nsay ```', 14).text).toBe('- item\nsay\n```\n\n```\n');
  });
  it('put in front of words that are there, they go into the box – up to the next empty line', () => {
    expect(openFence('hi ```foo\nbar\n\nbye', 6)).toEqual({ text: 'hi\n```\nfoo\nbar\n```\n\nbye', caret: 7 });
  });
  it('Enter behind a closing ``` or in a quote is a plain Enter', () => {
    expect(openFence('hi ```foo```', 12)).toBeNull();
    expect(openFence('```\nfoo```', 10)).toBeNull();
    expect(openFence('> ```', 5)).toBeNull();
  });
  it('a box around a selection, an empty one without; Backspace takes an empty one away', () => {
    expect(boxAround('run foo() now', 4, 9)).toEqual({ text: 'run\n```\nfoo()\n```\nnow', caret: 13 });
    const e = boxAround('hello ', 6, 6);
    expect(e).toEqual({ text: 'hello\n```\n\n```\n', caret: 10 });
    expect(dropEmpty(e.text, e.caret)).toEqual({ text: 'hello\n', caret: 6 });
    expect(dropEmpty('```\nx\n```\n', 4)).toBeNull();
  });
  it('knows the caret inside a box in the line, and outside it', () => {
    const t = 'fix ```foo()``` please';
    expect(fenceAt(t, 9)).toBeTruthy();
    for (const c of [2, 4, 15, 20]) expect(fenceAt(t, c)).toBeNull();
  });
});

describe('your message as it is drawn (decision 623)', () => {
  it.each([
    ['hello ```\nfoo\nbar\n``` thanks', 'hello\n```\nfoo\nbar\n```\nthanks'],
    ['hello ```js\nfoo\n```', 'hello\n```js\nfoo\n```'],
    ['fix ```foo()``` please', 'fix\n```\nfoo()\n```\nplease'],
    ['```this is my message```', '```\nthis is my message\n```'],
    ['```some text here\nmore```', '```\nsome text here\nmore\n```'],
    ['hi\n```a b\nc\n```\nbye', 'hi\n```\na b\nc\n```\nbye'],
    ['```py\nx = 1``` and ```y```', '```py\nx = 1\n```\nand\n```\ny\n```'],
    ['open ```\nfoo', 'open\n```\nfoo\n```'],
    ['```hello there', '```\nhello there\n```'],
  ])('%j', (t, want) => expect(plainFences(t)).toBe(want));
  it.each(['hello', 'what does ``` do?', '```js\nfoo\n```', 'a\n\n```\nx\n\ny\n```\n\nb', '````md\n```js\nx\n```\n````', '> ```\n> q\n> ```', '- a\n  ```sh\n  ls\n  ```', 'a ``` ``` b', 'use `` ``` `` for it', '```js\nopen', '```js\nconst t = "```";\n```'])('leaves %j as it is', (t) => expect(plainFences(t)).toBe(t));
  it('says where the boxes are', () => {
    expect(fenceBlocks('a ```b``` c ```d```').map((b) => [b.from, b.to])).toEqual([[2, 9], [12, 19]]);
  });
});
