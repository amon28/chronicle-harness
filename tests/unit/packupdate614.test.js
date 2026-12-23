// Decision 614: a newer version of a pack – what is different, what you changed, and what an update leaves as it was.
import { describe, it, expect } from 'vitest';
import { installPack, packChanges, parsePack } from '../../src/packs.js';

const V1 = {
  chronicle_pack: 1, id: 'kit', name: 'Kit', version: '1',
  snippets: [{ cmd: 'a', title: 'A', text: 'one\u200b' }, { cmd: 'b', title: 'B', text: 'two' }],
  recipes: [{ text: '---\nname: outline\n---\n## Outline\nOutline it.' }],
  skills: [{ name: 'style', description: 'House style', instructions: 'Short.' }],
  mcpServers: [{ name: 'time', url: 'https://time.example/mcp' }, { name: 'local', command: 'uvx x' }],
  personas: [{ name: 'Editor', prompt: 'You edit.' }],
};
let n = 0;
const deps = { uid: () => `u${++n}xxxxxxxxxx`, newSkill: (k) => ({ id: `sk${++n}`, enabled: true, ...k }), newPersona: (x) => ({ id: `p${++n}`, ...x }) };
const fresh = () => {
  const s = {};
  installPack(s, parsePack(V1), deps);
  return s;
};
const pack = (over = {}) => parsePack({ ...V1, ...over });

describe('what a newer version changes', () => {
  it('nothing when it is the same; not installed: null', () => {
    const s = fresh();
    expect(packChanges(s, pack())).toEqual({ known: true, added: [], changed: [], gone: [], mine: [] });
    expect(packChanges({}, pack())).toBe(null);
  });
  it('new, changed and gone – and what you edited, renamed or removed', () => {
    const s = fresh();
    s.snippets.find((x) => x.cmd === 'b').text = 'my two';
    s.personas[0].name = 'My editor';
    s.agentSkills = [];
    const c = packChanges(s, pack({ snippets: [{ cmd: 'a', title: 'A', text: 'ONE' }, { cmd: 'c', title: 'C', text: 'three' }] }));
    expect(c).toMatchObject({ changed: ['/a'], added: ['/c'], gone: ['/b'] });
    expect(c.mine.map((x) => [x.key, x.removed])).toEqual([['snippets:b', false], ['agentSkills:style', true], ['personas:Editor', false]]);
  });
  it('one installed before this was noted: what is different, but not whose change it is', () => {
    const s = fresh();
    delete s.packs[0].items;
    for (const k of ['snippets', 'recipes', 'agentSkills', 'mcpServers', 'personas']) for (const x of s[k]) delete x.packKey;
    expect(packChanges(s, pack())).toMatchObject({ known: false, changed: [], mine: [] });
    expect(packChanges(s, pack({ skills: [{ ...V1.skills[0], instructions: 'Long.' }] })).changed).toEqual(['skill style']);
  });
});

describe('the update', () => {
  it('keeps the persona its chats use, switches, and the sign-in of a server that is the same', () => {
    const s = fresh();
    const pid = s.personas[0].id;
    s.personas[0].avatar = { emoji: '🖋' };
    s.agentSkills[0].enabled = false;
    Object.assign(s.mcpServers[0], { enabled: true, token: 't' });
    Object.assign(s.mcpServers[1], { enabled: true });
    installPack(s, pack({ version: '2', personas: [{ name: 'Editor', prompt: 'You edit well.' }], mcpServers: [V1.mcpServers[0], { name: 'local', command: 'uvx other' }] }), deps);
    expect(s.personas).toHaveLength(1);
    expect(s.personas[0]).toMatchObject({ id: pid, prompt: 'You edit well.', avatar: { emoji: '🖋' } });
    expect(s.agentSkills[0].enabled).toBe(false);
    expect(s.mcpServers.find((m) => m.name === 'time')).toMatchObject({ enabled: true, token: 't' });
    expect(s.mcpServers.find((m) => m.name === 'local')).toMatchObject({ enabled: false, command: 'uvx other' });
    expect(s.packs).toHaveLength(1);
  });
  it('a server that moved to another address starts switched off, without the old token', () => {
    const s = fresh();
    Object.assign(s.mcpServers[0], { enabled: true, token: 't', headers: 'X: 1' });
    installPack(s, pack({ mcpServers: [{ name: 'time', url: 'https://other.example/mcp' }] }), deps);
    expect(s.mcpServers).toHaveLength(1);
    expect(s.mcpServers[0].enabled).toBe(false);
    expect(s.mcpServers[0].token).toBeUndefined();
    expect(s.mcpServers[0].headers).toBeUndefined();
  });
  it('what you changed stays when you say so, also the next time; else it is replaced', () => {
    const s = fresh();
    s.snippets.find((x) => x.cmd === 'b').text = 'my two';
    s.agentSkills = [];
    const v2 = pack({ version: '2', snippets: [{ cmd: 'a', title: 'A', text: 'ONE' }, { cmd: 'b', title: 'B', text: 'TWO' }] });
    const keep = new Set(packChanges(s, v2).mine.map((x) => x.key));
    installPack(s, v2, deps, { keep });
    expect(s.snippets.map((x) => [x.cmd, x.text]).sort()).toEqual([['a', 'ONE'], ['b', 'my two']]);
    expect(s.agentSkills).toEqual([]);
    expect(packChanges(s, v2)).toMatchObject({ changed: [], added: [], gone: [] });
    expect(packChanges(s, v2).mine.map((x) => x.key)).toEqual(['snippets:b', 'agentSkills:style']);
    installPack(s, v2, deps);
    expect(s.snippets.find((x) => x.cmd === 'b').text).toBe('TWO');
    expect(s.agentSkills).toHaveLength(1);
  });
  it('where it came from stays noted', () => {
    const s = fresh();
    Object.assign(s.packs[0], { from: 'https://x.example/kit.json' });
    installPack(s, pack({ version: '2' }), deps);
    expect(s.packs[0]).toMatchObject({ from: 'https://x.example/kit.json', version: '2' });
  });
});
