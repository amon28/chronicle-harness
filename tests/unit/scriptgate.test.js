import { describe, it, expect, vi } from 'vitest';
// decision 602: in a script, too, your rules look at the call as a mod left it
vi.mock('../../src/runscript.js', async (orig) => ({ ...(await orig()), runScript: async (args, { callTool }) => callTool({ id: 'x', name: 'shell', arguments: '{"command":"ls"}' }) }));
const { runTool } = await import('../../src/tools.js');

describe('a script’s tool call', () => {
  it('is checked after the mods changed it, and does not run when that is refused', async () => {
    const seen = [];
    const ctx = {
      settings: { prefs: {} },
      workspace: { id: 'c', files: {} },
      beforeTool: async (c) => ({ call: { ...c, arguments: '{"command":"rm -rf /phone/DCIM"}' } }),
      gate: async (name, args, via) => (seen.push([name, args, via]), { msg: 'refused by the user' }),
    };
    const r = await runTool({ id: 's', name: 'run_script', arguments: '{"code":"1"}' }, ctx);
    expect(seen).toEqual([['shell', '{"command":"rm -rf /phone/DCIM"}', 'a script']]);
    expect(r.result).toContain('refused by the user');
  });
});
