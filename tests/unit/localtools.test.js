import { describe, expect, it } from 'vitest';
import { PHONE_TOOLS, parseToolCalls, phoneToolDefs, toolBlock, toolCallFilter, withTools } from '../../src/localtools.js';
import { toolDefs, toolsSystemPrompt } from '../../src/tools.js';
import { llamaMessages, nativeTurns } from '../../src/ondevice.js';

// decision 299: tools for the phone's own models, in the prompt
const names = new Set(['web_search', 'fetch_url', 'read_file']);
const tok = (s) => s.length / 3.5;

describe('the phone tool set', () => {
  it('is a few tools, a line each – a fraction of the cloud set', () => {
    const all = toolDefs({ web: true, files: true, memory: true, image: true });
    const small = phoneToolDefs(all);
    expect(small.map((d) => d.function.name)).toEqual(PHONE_TOOLS);
    for (const d of small) expect(d.function.description.length).toBeLessThanOrEqual(160);
    const phone = tok(toolBlock(small));
    const cloud = tok(JSON.stringify(all) + toolsSystemPrompt({ web: true, files: true, memory: true, image: true, skills: [] }, 0));
    expect(phone).toBeLessThan(700);
    expect(phone * 8).toBeLessThan(cloud);
    expect(toolBlock(small)).toMatch(/^- web_search\(query, num_results\?: integer\) – Search the web for current information/m);
  });
  it('only the tools that are on in the chat', () => {
    expect(phoneToolDefs(toolDefs({ web: true })).map((d) => d.function.name)).toEqual(['web_search', 'fetch_url', 'memory']);
  });
});

describe('reading a call out of a reply', () => {
  it('the tagged form, with the text before it kept', () => {
    const r = parseToolCalls('Let me look.\n<tool_call>{"name": "web_search", "arguments": {"query": "news today"}}</tool_call>', names);
    expect(r.text).toBe('Let me look.');
    expect(r.calls).toHaveLength(1);
    expect(r.calls[0]).toMatchObject({ name: 'web_search', arguments: '{"query":"news today"}' });
  });
  it("a small model's slips: no closing tag, a trailing comma, Gemma-style tags, a fence inside, two calls", () => {
    expect(parseToolCalls('<tool_call>{"name":"web_search","arguments":{"query":"a",}}', names).calls[0].name).toBe('web_search');
    expect(parseToolCalls('<|tool_call>{"name":"fetch_url","arguments":{"urls":["https://x.org"]}}<tool_call|>', names).calls[0].arguments).toBe('{"urls":["https://x.org"]}');
    expect(parseToolCalls('<tool_call>```json\n{"name":"read_file","parameters":{"path":"a.md"}}\n```</tool_call>', names).calls[0].arguments).toBe('{"path":"a.md"}');
    expect(parseToolCalls('<tool_call>{"name":"web_search","arguments":{"query":"a"}}</tool_call>\n<tool_call>{"name":"web_search","arguments":{"query":"b"}}</tool_call>', names).calls).toHaveLength(2);
  });
  it('a reply that is only the JSON of a call', () => {
    expect(parseToolCalls('```json\n{"name": "web_search", "arguments": {"query": "x"}}\n```', names)).toMatchObject({ text: '', calls: [{ name: 'web_search' }] });
  });
  it('a tagged call to a tool the chat lacks still goes (the engine says it is not available); untagged JSON that is an answer is not a call', () => {
    expect(parseToolCalls('<tool_call>{"name":"shell","arguments":{}}</tool_call>', names)).toMatchObject({ text: '', calls: [{ name: 'shell' }] });
    expect(parseToolCalls('{"city": "Manila", "temp": 31}', names)).toEqual({ text: '{"city": "Manila", "temp": 31}', calls: [] });
    expect(parseToolCalls('Hello there!', names)).toEqual({ text: 'Hello there!', calls: [] });
  });
});

describe('while the reply streams', () => {
  it('the call is never shown as words, even split over pieces', () => {
    const f = toolCallFilter();
    const shown = ['Sure, ', 'checking.', '\n<to', 'ol_call>{"name":', '"web_search"}', '</tool_call>'].map((p) => f.push(p)).join('');
    expect(shown).toBe('Sure, checking.\n');
  });
  it('a "<" that is not a tag comes through', () => {
    const f = toolCallFilter();
    const shown = ['1 <', ' 2 and a<b'].map((p) => f.push(p)).join('');
    expect(shown + f.rest('1 < 2 and a<b')).toBe('1 < 2 and a<b');
  });
  it('a reply that starts like a bare call is held only while it could be one; code streams at once', () => {
    const f = toolCallFilter();
    expect(f.push('{"na')).toBe('');
    expect(f.push('me": "web_search"')).toBe('');
    const g = toolCallFilter();
    expect(g.push('```')).toBe('');
    expect(g.push('python\nprint(1)')).toBe('```python\nprint(1)');
    const h = toolCallFilter();
    expect(h.push('{"a": 1}')).toBe('{"a": 1}');
  });
});

describe('the chat as turns for the engine', () => {
  const msgs = [
    { role: 'system', content: 'You are Ila.' },
    { role: 'user', content: 'search the news today' },
    { role: 'assistant', content: '', tool_calls: [{ id: 'c1', type: 'function', function: { name: 'web_search', arguments: '{"query":"news today"}' } }] },
    { role: 'tool', tool_call_id: 'c1', content: 'Result 1: ' + 'x'.repeat(20000) }, // named by its call, as the engine sends it
  ];
  const defs = phoneToolDefs(toolDefs({ web: true }));
  it('tools first in the instructions; the call as written; the result as a cut <tool_response>', () => {
    const out = withTools(msgs, defs, 4096);
    expect(out[0].content).toMatch(/^## Tools/);
    expect(out[1].content).toBe('You are Ila.');
    expect(out[3]).toEqual({ role: 'assistant', content: '<tool_call>{"name": "web_search", "arguments": {"query": "news today"}}</tool_call>' }); // as the model writes it
    expect(out[4].role).toBe('user');
    expect(out[4].content).toMatch(/^<tool_response name="web_search">\nResult 1: x+\n\[… \d+ more characters cut\]\n<\/tool_response>$/);
    expect(out[4].content.length).toBeLessThan(5000);
  });
  it('both engines get the tool list and answer the result', () => {
    const t = nativeTurns(withTools(msgs, defs, 4096), 4096);
    expect(t.system).toMatch(/^## Tools[\s\S]*You are Ila\./);
    expect(t.prompt).toMatch(/^<tool_response/);
    expect(t.history.at(-1).content).toMatch(/<tool_call>/);
    const l = llamaMessages(withTools(msgs, defs, 4096), 4096, 1024);
    expect(l[0].content).toMatch(/^## Tools/);
    expect(l.at(-1)).toMatchObject({ role: 'user' });
    expect(l.at(-1).content).toMatch(/^<tool_response/);
  });
});

describe('review fixes (decision 299)', () => {
  it('a call cut by the length limit goes as it is, so the tool says it was cut off; a reply that simply ended is forgiven', () => {
    const t = 'Saving.<tool_call>{"name": "write_file", "arguments": {"path": "a.md", "content": "long tex';
    const cut = parseToolCalls(t, names, { cut: true });
    expect(cut.text).toBe('Saving.');
    expect(cut.calls).toMatchObject([{ name: 'write_file', arguments: '{"path": "a.md", "content": "long tex' }]);
    expect(() => JSON.parse(cut.calls[0].arguments)).toThrow();
    expect(parseToolCalls('<tool_call>{"name": "web_search", "arguments": {"query": "abc"}', names).calls[0].arguments).toBe('{"query":"abc"}');
  });
  it('</tool_call> inside the arguments, and a second call after one without its closing tag', () => {
    const html = parseToolCalls('<tool_call>{"name": "write_file", "arguments": {"path": "d.md", "content": "use </tool_call> to end"}}</tool_call>', names);
    expect(JSON.parse(html.calls[0].arguments).content).toBe('use </tool_call> to end');
    const two = parseToolCalls('<tool_call>{"name": "web_search", "arguments": {"query": "a"}}\n<tool_call>{"name": "web_search", "arguments": {"query": "b"}}</tool_call>', names);
    expect(two.calls.map((c) => JSON.parse(c.arguments).query)).toEqual(['a', 'b']);
  });
  it('the results of one step share the room; a request without tools still gets the steps as text', () => {
    const big = 'y'.repeat(9000);
    const msgs = [
      { role: 'system', content: 'Card. '.repeat(500) },
      { role: 'user', content: 'compare' },
      { role: 'assistant', content: 'Reading both.', tool_calls: [{ id: 'a', function: { name: 'read_file', arguments: '{"path":"a"}' } }, { id: 'b', function: { name: 'read_file', arguments: '{"path":"b"}' } }] },
      { role: 'tool', tool_call_id: 'a', content: big },
      { role: 'tool', tool_call_id: 'b', content: big },
    ];
    const defs = phoneToolDefs(toolDefs({ files: true }));
    const out = withTools(msgs, defs, 4096);
    const results = out.filter((m) => /^<tool_response/.test(m.content));
    expect(results.map((m) => /name="(\w+)"/.exec(m.content)[1])).toEqual(['read_file', 'read_file']);
    const total = results.reduce((n, m) => n + m.content.length, 0);
    expect(total).toBeLessThan(4096 * 3 * 0.5);
    // the question, the call and the opening of each result survive the engine's own trim
    const l = llamaMessages(out, 4096, 1024);
    const flat = JSON.stringify(l);
    expect(flat).toContain('compare');
    expect(flat).toContain('<tool_call>');
    expect(flat).toContain('<tool_response name=\\"read_file\\">');
    // no tools offered (a continuation): no tool list, but the steps are still text, not the user's words
    const plain = withTools(msgs, null, 4096);
    expect(plain[0].content).toMatch(/^Card\./);
    expect(plain.some((m) => m.role === 'tool' || m.tool_calls)).toBe(false);
    expect(plain[2].content).toMatch(/^Reading both\.<tool_call>/);
  });
});
