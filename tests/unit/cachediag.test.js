import { describe, it, expect } from 'vitest';
import { randomBytes } from 'node:crypto';
import v8 from 'node:v8';
import vm from 'node:vm';
import { cacheBreak, cacheBreakText, requestShape } from '../../src/cachediag.js';

const req = (msgs, tools = [{ function: { name: 'read_file' } }], model = 'm') => ({ model, tools, messages: msgs });
const S = { role: 'system', content: 'You are helpful.' };
const u = (t) => ({ role: 'user', content: t });
const a = (t) => ({ role: 'assistant', content: t });
const late = (t) => ({ role: 'system', content: t });

describe('where the prompt cache stopped matching', () => {
  it('a request that continues the one before: no break, even when the per-turn context at the end changed', () => {
    const one = requestShape(req([S, u('hi'), late('Memories: A')]));
    const two = requestShape(req([S, u('hi'), a('hello'), u('more'), late('Memories: B')]));
    expect(cacheBreak(one, two)).toBeNull();
    expect(cacheBreakText(null)).toMatch(/reuse/);
  });
  it('a changed system prompt, tool list or model is named', () => {
    const one = requestShape(req([S, u('hi')]));
    expect(cacheBreak(one, requestShape(req([{ role: 'system', content: 'Memories moved in here' }, u('hi')]))).at).toBe('system');
    expect(cacheBreak(one, requestShape(req([S, u('hi')], [])))).toMatchObject({ at: 'tools', reused: 0 });
    expect(cacheBreak(one, requestShape(req([S, u('hi')], undefined, 'other'))).at).toBe('model');
  });
  it('an older message that changed (a trimmed tool result) says how much is still reused', () => {
    const one = requestShape(req([S, u('a'), a('long result'), u('b')]));
    const b = cacheBreak(one, requestShape(req([S, u('a'), a('trimmed'), u('b'), a('x'), u('c')])));
    expect(b).toMatchObject({ at: 'message', index: 2, reused: 2 });
    expect(cacheBreakText(b)).toBe('Cache: changed from message #3 of 6 – the 2 before it can be reused');
  });
});

const pic = (n = 120000) => 'data:image/jpeg;base64,' + randomBytes(n).toString('base64');
const seen = (url, text = '[Images from view_images, in order: a.jpg]') => ({ role: 'user', content: [{ type: 'text', text }, { type: 'image_url', image_url: { url } }] });
/** The picture with one character changed (its length stays). */
const poke = (url, at) => url.slice(0, at) + (url[at] === 'A' ? 'B' : 'A') + url.slice(at + 1);
const breakAt = (before, after) => cacheBreak(requestShape(req([S, u('hi'), before])), requestShape(req([S, u('hi'), after, a('ok'), u('more')])));
const CHANGED = { at: 'message', index: 2, reused: 2 };

describe('messages with pictures', () => {
  it('the same picture is no break; another picture, text, order or detail is', () => {
    const url = pic();
    const long = 'x'.repeat(5000);
    expect(breakAt(seen(url), JSON.parse(JSON.stringify(seen(url))))).toBeNull();
    expect(breakAt(seen(url), seen(pic()))).toMatchObject(CHANGED);
    expect(breakAt(seen(url), seen(url.slice(0, 60000) + url.slice(60004)))).toMatchObject(CHANGED); // another length
    for (const at of [30, url.length >> 1, url.length - 3]) expect(breakAt(seen(url), seen(poke(url, at)))).toMatchObject(CHANGED);
    expect(breakAt(seen(url), seen(url, 'other words'))).toMatchObject(CHANGED);
    expect(breakAt(seen(url, long + 'a' + long), seen(url, long + 'b' + long))).toMatchObject(CHANGED); // a text is read whole
    const two = [url, pic()].map((x) => ({ type: 'image_url', image_url: { url: x } }));
    expect(breakAt({ role: 'user', content: two }, { role: 'user', content: [...two].reverse() })).toMatchObject(CHANGED);
    expect(breakAt(seen(url), { role: 'user', content: [seen(url).content[0], { type: 'image_url', image_url: { url, detail: 'low' } }] })).toMatchObject(CHANGED);
    // a small picture and a picture's address on the web are read whole
    const small = pic(600);
    for (const at of [280, 500]) expect(breakAt(seen(small), seen(poke(small, at)))).toMatchObject(CHANGED);
    const web = 'https://example.com/?' + 'q'.repeat(3000);
    expect(breakAt(seen(web), seen(poke(web, 600)))).toMatchObject(CHANGED);
  });
  it('a picture is not read whole: a change between the pieces that are is not seen', () => {
    const url = pic();
    const other = poke(url, 40000); // between the pieces
    expect(breakAt(seen(url), seen(other))).toBeNull();
  });
  it('keeps no picture in memory', () => {
    v8.setFlagsFromString('--expose_gc');
    const gc = vm.runInNewContext('gc');
    const used = () => (gc(), process.memoryUsage().heapUsed);
    const start = used();
    const shapes = Array.from({ length: 60 }, () => requestShape(req([S, seen(pic(300000))]))); // 24 MB of base64
    expect(used() - start).toBeLessThan(4e6);
    expect(shapes).toHaveLength(60);
  });
});
