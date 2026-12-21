import { describe, expect, it } from 'vitest';
import { checkArgs, nestedUnknown } from '../../src/cctools.js';
import { repairArgs } from '../../src/argcheck.js';

// decision 529: fields inside an object (or a list of them) that its schema does not have are said, not dropped silently
const schema = {
  type: 'object',
  properties: {
    persona: { type: 'string' },
    look: { type: 'object', properties: { appearance: { type: 'string' }, cast: { type: 'array', items: { type: 'object', properties: { name: { type: 'string' }, appearance: { type: 'string' } } } }, extra: { type: 'object', additionalProperties: true, properties: { a: { type: 'string' } } } } },
  },
  required: ['persona'],
};

describe('nested fields a tool does not take', () => {
  it('are found with their path, in objects and lists of objects', () => {
    expect(nestedUnknown(schema, { persona: 'X', look: { appearnce: 'a', cast: [{ name: 'Ren' }, { name: 'Mio', image: 'a.png' }], extra: { b: 1 } } })).toEqual(['look.appearnce', 'look.cast[1].image']);
  });
  it('the note says what that place takes – for Chronicle tools in a normal chat and in Claude Code', () => {
    const args = { persona: 'X', look: { cast: [{ name: 'Ren', image: 'a.png' }] } };
    expect(checkArgs('edit_persona', schema, args).note).toContain('"look.cast[0].image" (it takes name, appearance)');
    const r = repairArgs('edit_persona', schema, JSON.stringify(args));
    expect(r.note).toContain('not used – no such field: "look.cast[0].image"');
  });
  it('MCP and mod tools are not checked (they may take more than they list)', () => {
    expect(checkArgs('mcp_x', schema, { persona: 'X', look: { foo: 1 } }, { lenient: true }).note).toBe('');
  });
});
