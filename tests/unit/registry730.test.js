// Decision 730: a header the registry gives with its form ("Bearer {api_key}") is sent in that form.
import { describe, it, expect } from 'vitest';
import { describeEntry, serverFrom } from '../../src/mcpregistry.js';

const entry = (headers) => describeEntry({ server: { name: 'io.example/tool', title: 'Tool', remotes: [{ type: 'streamable-http', url: 'https://tool.example/mcp', headers }] } });
const made = (headers, values) => {
  const e = entry(headers);
  return serverFrom(e, e.options[0], values, { id: 'x', secret: 's' }).headers;
};
describe('a remote server of the registry', () => {
  const auth = { name: 'Authorization', description: 'Your API key', value: 'Bearer {api_key}', isRequired: true, isSecret: true };
  it('puts the key you enter into the form the entry gives', () => {
    expect(made([auth], { Authorization: 'made-up-key' })).toBe('Authorization: Bearer made-up-key');
  });
  it('does not put it there twice when you typed the whole header', () => {
    expect(made([auth], { Authorization: 'Bearer made-up-key' })).toBe('Authorization: Bearer made-up-key');
    expect(made([auth], { Authorization: 'bearer made-up-key' })).toBe('Authorization: bearer made-up-key');
  });
  it('a form with a $, and a key that begins like the form', () => {
    const dollar = { ...auth, value: 'Bearer ${API_KEY}' };
    expect(made([dollar], { Authorization: 'abc' })).toBe('Authorization: Bearer abc');
    expect(made([dollar], { Authorization: 'Bearer abc' })).toBe('Authorization: Bearer abc');
    expect(made([auth], { Authorization: 'bearerish123' })).toBe('Authorization: Bearer bearerish123');
  });
  it('leaves other headers as they were: no form, two blanks in it, nothing entered', () => {
    expect(made([{ name: 'X-Key', isSecret: true }], { 'X-Key': 'k$&1' })).toBe('X-Key: k$&1');
    expect(made([{ name: 'X-Two', value: '{a}:{b}', isRequired: true }], { 'X-Two': 'p:q' })).toBe('X-Two: p:q');
    expect(made([auth], {})).toBe('');
  });
});
