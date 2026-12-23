import { describe, expect, it } from 'vitest';
import { bigParts, canShorten, toolGroups } from '../../src/ctxparts.js';

describe('what takes the most space (decision 637)', () => {
  const messages = [
    { role: 'user', content: 'x'.repeat(360) },
    { role: 'assistant', content: 'Done.', rounds: [{ calls: [{ id: '1', name: 'shell', arguments: '{}', result: 'y'.repeat(7200) }, { id: '2', name: 'write_file', arguments: 'z'.repeat(3600), result: 'ok' }] }] },
    { role: 'user', content: 'again' },
    { role: 'assistant', content: '', rounds: [{ calls: [{ id: '1', name: 'read_file', arguments: '{}', result: 'q'.repeat(720) }] }] },
  ];
  const at = (mi, x) => Object.defineProperty(x, '_mi', { value: mi, enumerable: false });
  const step = (mi) => at(mi, { role: 'assistant', content: '', tool_calls: messages[mi].rounds[0].calls.map((c) => ({ id: c.id, function: { name: c.name, arguments: c.arguments } })) });
  const hist = [
    at(0, { role: 'user', content: messages[0].content }),
    step(1),
    at(1, { role: 'tool', tool_call_id: '1', content: 'y'.repeat(900) }), // as sent: shortened
    at(1, { role: 'tool', tool_call_id: '2', content: 'ok' }),
    at(1, { role: 'assistant', content: 'Done.' }),
    { role: 'system', content: 'not of the chat' },
    at(2, { role: 'user', content: [{ type: 'text', text: 'again' }, { type: 'image_url', image_url: { url: 'data:' } }] }),
    step(3),
    at(3, { role: 'tool', tool_call_id: '1', content: 'q'.repeat(720) }),
  ];
  it('each piece as it is sent, with its message; arguments count; the same id in two replies is two calls', () => {
    const l = bigParts(hist, messages);
    expect(l.map((p) => [p.mi, p.call?.name || p.kind, p.tokens])).toEqual([[2, 'user', 1102], [1, 'write_file', 1001], [1, 'shell', 251], [3, 'read_file', 201], [0, 'user', 100], [1, 'assistant', 2]]);
    expect(l.filter(canShorten).map((p) => p.call.name)).toEqual(['write_file']);
    expect(canShorten({ ...l[1], call: { ...l[1].call, short: true } })).toBe(false);
  });
  it('tools by where they come from', () => {
    const d = (name) => ({ function: { name, description: 'd'.repeat(360) } });
    const l = toolGroups([d('shell'), d('read_file'), d('mcp_docs_get'), d('mcp_docs_old_get'), d('mcp_docs_old_list'), d('mod_a_b__roll'), d('tool_mine'), d('load_tools')], { servers: [{ name: 'Docs' }, { name: 'docs old' }], mods: [{ id: 'a-b', name: 'Dice' }] });
    expect(Object.fromEntries(l.map((g) => [g.name, g.count]))).toEqual({ 'The app’s own tools': 2, 'MCP server Docs': 1, 'MCP server docs old': 2, 'Mod Dice': 1, 'Saved tools': 1, 'Names of the tools that wait (load_tools)': 1 });
    expect(toolGroups(undefined)).toEqual([]);
  });
});
