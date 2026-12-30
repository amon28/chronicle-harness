import { describe, it, expect } from 'vitest';
import { moreFound, splitDeferred, loadToolsDef, pickToLoad, deferredList } from '../../src/deferred.js';

const def = (name, desc = 'Does a thing. More text here.') => ({ type: 'function', function: { name, description: desc, parameters: { type: 'object', properties: { x: { type: 'string', description: 'y'.repeat(300) } } } } });
describe('deferred tools', () => {
  it('a few small tools are sent as they are', () => {
    const r = splitDeferred([def('tool_a'), def('tool_b')]);
    expect(r.active).toHaveLength(2);
    expect(r.deferred).toHaveLength(0);
  });
  it('many tools are held back except the ones already loaded', () => {
    const many = Array.from({ length: 30 }, (_, i) => def('mcp_s_t' + i, `[S] Tool number ${i}. Long.`));
    const r = splitDeferred(many, ['mcp_s_t3']);
    expect(r.active.map((d) => d.function.name)).toEqual(['mcp_s_t3']);
    expect(r.deferred).toHaveLength(29);
    const lt = loadToolsDef(r.deferred);
    expect(lt.function.description).toContain('- mcp_s_t4: Tool number 4.');
  });
  it('load by name or by a search word', () => {
    const d = [def('tool_weather', 'Gets the weather.'), def('mcp_gh_issue', 'Create a GitHub issue.')];
    expect(pickToLoad({ names: ['tool_weather', 'nope'] }, d)).toEqual({ names: ['tool_weather'], missing: ['nope'] });
    expect(pickToLoad({ query: 'github' }, d).names).toEqual(['mcp_gh_issue']);
  });
});

describe('a search loads the best matches only', () => {
  it('name first, then the description; the rest is named', () => {
    const d = [def('x1', 'About an app.'), def('mcp_app_a'), def('happy'), def('open_app'), def('app'), ...Array.from({ length: 50 }, (_, i) => def('z' + i, 'Happily.')), def('other')];
    const r = pickToLoad({ query: 'App' }, d);
    expect(r.names).toEqual(['app', 'mcp_app_a', 'open_app', 'happy']); // names fit: what only mentions the word is named
    expect(r.more).toHaveLength(51);
    expect(moreFound(r.more)).toContain('51 more matches, not loaded: x1, z0, z1, z10,');
    expect(moreFound(r.more)).toContain('and 11 others');
  });
  it('names are never limited, and those asked for beside a search do not use up its room', () => {
    const d = Array.from({ length: 20 }, (_, i) => def('t' + i, 'Weather.'));
    expect(pickToLoad({ names: d.map((x) => x.function.name) }, d)).toEqual({ names: d.map((x) => x.function.name), missing: [] });
    expect(pickToLoad({ names: ['t9'], query: 'weather' }, d).names).toEqual(['t9', 't0', 't1', 't10', 't11', 't12']);
    expect(moreFound()).toBe('');
  });
  it("on the app's own list no word loads more than 5", async () => {
    const { splitBuiltins } = await import('../../src/deferred.js');
    const { toolDefs } = await import('../../src/tools.js');
    const { deferred } = splitBuiltins(toolDefs({ web: true, python: true, files: true, phone: true, intents: true, device: true, phonectl: true, delegate: true, creator: true, browser: true, shell: true, preview: true, autonomy: true, vision: true, models: [] }), []);
    for (const query of ['a', 'app', 'save', 'chat']) expect(pickToLoad({ query }, deferred).names.length).toBeLessThanOrEqual(5);
    const all = pickToLoad({ query: 'a' }, deferred);
    expect(all.names.length + all.more.length).toBeGreaterThan(30); // the others are named
  });
  it('the same search again loads nothing more, and what is loaded is not "not found"', () => {
    const d = Array.from({ length: 20 }, (_, i) => def('t' + i, 'Weather.'));
    const one = pickToLoad({ query: 'weather' }, d).names;
    const rest = d.filter((x) => !one.includes(x.function.name));
    const again = pickToLoad({ query: 'weather' }, rest, d);
    expect(again).toMatchObject({ names: [], already: one, missing: [] });
    expect(again.more).toHaveLength(15);
    expect(pickToLoad({ names: [one[0], 't9', 'nope'] }, rest, d)).toEqual({ names: ['t9'], missing: ['nope'], already: [one[0]] });
  });
  it('the first line of a description counts more than a word far down in it', () => {
    const d = [...Array.from({ length: 6 }, (_, i) => def('a' + i, 'Does something else entirely, at length and in detail. Then it can call.')), def('phone', 'Call a number, or answer.')];
    expect(pickToLoad({ query: 'call' }, d).names[0]).toBe('phone');
  });
});

describe('built-in tools on demand (decision 175)', () => {
  it('holds back the seldom-used ones until they are loaded, keeps the everyday ones', async () => {
    const { splitBuiltins, ON_DEMAND } = await import('../../src/deferred.js');
    const { toolDefs } = await import('../../src/tools.js');
    const on = { web: true, python: true, files: true, phone: true, intents: true, device: true, phonectl: true, delegate: true, creator: true, browser: true, shell: true, preview: true, autonomy: true, claudecode: { models: [] }, vision: true, models: [] };
    const all = toolDefs(on);
    const names = (l) => l.map((d) => d.function.name);
    const { active, deferred } = splitBuiltins(all, []);
    for (const n of ['read_file', 'write_file', 'shell', 'web_search', 'fetch_url', 'browser', 'run_python', 'phone_read', 'memory', 'ask_user']) expect(names(active)).toContain(n);
    for (const n of ['calendar', 'places', 'save_character', 'schedule_task', 'claude_code', 'phone_control']) expect(names(deferred)).toContain(n);
    expect(deferred.every((d) => ON_DEMAND.has(d.function.name))).toBe(true);
    // what it saves: well over a third of the definitions
    const size = (l) => JSON.stringify(l).length;
    expect(size(deferred) / size(all)).toBeGreaterThan(0.35);
    // loaded ones are sent again
    expect(names(splitBuiltins(all, ['calendar']).active)).toContain('calendar');
  });
});

describe('the load_tools list within budget (decision 269)', () => {
  const def = (name, d = 'Does a thing that is described at some length here.') => ({ type: 'function', function: { name, description: d } });
  it('built-ins come first and are never cut off behind a hundred MCP tools; the rest go to names only, then "and N more"', () => {
    const mcp = Array.from({ length: 400 }, (_, i) => def(`mcp_server_tool_number_${i}`, 'An MCP tool with a long description that takes up a good part of the budget. More words.'));
    const all = [...mcp, def('calendar', 'Read and add calendar events.'), def('claude_code', 'Run Claude Code.')];
    const t = deferredList(all);
    expect(t.split('\n')[0]).toBe('- calendar: Read and add calendar events.');
    expect(t.split('\n')[1]).toBe('- claude_code: Run Claude Code.');
    expect(t).toMatch(/- also \(names only – load_tools with a query searches their descriptions\): mcp_server_tool_number_\d+, /);
    expect(t).toMatch(/- … and \d+ more: load_tools with a query/);
    expect(t.length).toBeLessThan(8600);
    expect(loadToolsDef(all).function.description).toContain('- calendar:');
  });
  it('a short list is every tool with its line', () => {
    expect(deferredList([def('a', 'One.'), def('b', 'Two.')])).toBe('- a: One.\n- b: Two.');
  });
});

describe('the one line of a deferred tool', () => {
  it('is cut at a word with …, and a too-short first sentence takes the next one', () => {
    const d = (desc) => ({ type: 'function', function: { name: 't', description: desc } });
    expect(deferredList([d('Short one. It lists the jobs kept on the computer for an hour.')])).toBe('- t: Short one. It lists the jobs kept on the computer for an hour.');
    const long = deferredList([d('Look at the phone calendar and the contacts and the location and the places nearby and the weather and the time zones of the cities the user travels to and much more besides.')]);
    expect(long).toMatch(/^- t: Look at the phone calendar .*[a-z]…$/);
    expect(long.length).toBeLessThan(150);
  });
});
