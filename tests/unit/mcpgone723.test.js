import { describe, expect, it, vi } from 'vitest';

const ran = [];
vi.mock('../../src/mcp.js', async (orig) => ({
  ...(await orig()),
  callTool: vi.fn(async (sv, tool) => (ran.push(`${sv.name} ${tool}`), { text: 'done', images: [], isError: false })),
  runResourceTool: vi.fn(async (list) => ({ ok: true, text: list.map((s) => s.name).join() || 'none' })),
}));
const { runTool } = await import('../../src/tools.js');

// Decision 723: a reply goes on with the tools it began with; a server you switched off or removed meanwhile was still
// called – and a command server was started again for it.
describe('a server switched off or removed while a reply uses it', () => {
  const notes = () => ({ id: 'm1', name: 'notes', enabled: true });
  const go = (sv, mcpServers, name = 'mcp_notes_add') => runTool({ name, arguments: '{}' }, { settings: { mcpServers }, mcpRoute: { mcp_notes_add: { server: sv, tool: 'add' }, mcp_resource: { resources: [sv] } } });
  it('is not called any more, and the model is told', async () => {
    const sv = notes();
    expect((await go(sv, [sv])).result).toMatch(/^done/);
    for (const now of [[], [{ ...sv, enabled: false }], [{ ...sv, disabledTools: ['add'] }]]) {
      const r = await go(sv, now);
      expect(r.ok).toBe(false);
      expect(r.result).toMatch(/^Not run: .*meanwhile/);
    }
    expect(ran).toEqual(['notes add']);
  });
  it('nor asked for its documents', async () => {
    const sv = notes();
    expect((await go(sv, [sv], 'mcp_resource')).result).toMatch(/^notes/);
    expect((await go(sv, [], 'mcp_resource')).result).toMatch(/^none/);
  });
});
