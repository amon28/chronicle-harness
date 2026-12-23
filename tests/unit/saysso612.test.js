import { describe, expect, it } from 'vitest';

const store = {};
globalThis.localStorage = { getItem: (k) => store[k] ?? null, setItem: (k, v) => (store[k] = String(v)), removeItem: (k) => delete store[k] };
const { activeLore, importLorebook, nearTexts, pickNear, worldInfoJson } = await import('../../src/lore.js');
const { MAX_FILE, cutNote, editSkill, runSkillTool, skillFromFiles, upsertSkill } = await import('../../src/skills.js');
const { runPhoneCtlTool } = await import('../../src/phonectl.js');
const { runTool } = await import('../../src/tools.js');

// decision 612: lorebook entries by meaning – how close they have to be; and what was cut or failed says so
const entry = (id, more = {}) => ({ id, name: id, keys: [`${id}-key`], content: `About ${id}.`, enabled: true, ...more });

describe('lorebook entries by meaning: strict, normal, loose', () => {
  const book = (nearness) => ({ id: 'b', name: 'World', byMeaning: true, ...(nearness ? { nearness } : {}), entries: ['a', 'b', 'c', 'd', 'e'].map((x) => entry(x)) });
  const sims = new Map([['a', 0.32], ['b', 0.45], ['c', 0.55], ['d', 0.35], ['e', 0.1]]);
  const ids = (b) => [...pickNear([b], sims).keys()];
  it('each book has its own line, at most three start, the likest first', () => {
    expect(ids(book('strict'))).toEqual(['c']);
    expect(ids(book())).toEqual(['c', 'b']);
    expect(ids(book('loose'))).toEqual(['c', 'b', 'd']);
    const two = [{ ...book('strict'), entries: [entry('b')] }, { ...book('loose'), entries: [entry('a')] }];
    expect([...pickNear(two, new Map([['b', 0.45], ['a', 0.32]])).keys()]).toEqual(['a']);
  });
  it('the entries always on, off or empty are not compared', () => {
    const b = { entries: [entry('a'), entry('b', { constant: true }), entry('c', { enabled: false }), entry('d', { content: ' ' })] };
    expect(nearTexts([b])).toEqual([{ id: 'a', text: 'a: About a.' }]);
  });
  it('an entry that came by its meaning says how alike it is; one with its keyword does not', () => {
    const near = new Map([['b', 0.45], ['c', 0.55]]);
    const { hits } = activeLore([book()], 'the c-key is here', { near });
    expect(hits.map((h) => [h.entry.id, h.near])).toEqual([['b', 0.45], ['c', undefined]]);
  });
  it('the choice goes out and comes back with the lorebook', () => {
    expect(importLorebook(JSON.parse(JSON.stringify(worldInfoJson(book('strict')))), 'x', 'n')).toMatchObject({ byMeaning: true, nearness: 'strict' });
    expect(importLorebook({ ...worldInfoJson(book()), nearness: 'odd' }, 'x', 'n').nearness).toBeUndefined();
  });
});

describe('a skill file that is too long', () => {
  const long = 'x'.repeat(MAX_FILE + 5);
  const files = [{ path: 'big.md', content: long }, { path: 'ok.md', content: 'fine' }];
  it('is cut, and every way of saving it says which one', async () => {
    const list = [];
    let cut = [];
    upsertSkill(list, { name: 'my-skill', description: 'd', instructions: 'i', files }, 'agent', cut);
    expect(list[0].files['big.md'].length).toBe(MAX_FILE);
    expect(cutNote(cut)).toBe('Too long, so cut: big.md (the first 200,000 of 200,005 characters were kept).');
    cut = [];
    editSkill(list, { name: 'my-skill', edits: [{ file: 'ok.md', old_text: 'fine', new_text: long }] }, cut);
    expect(cut.length).toBe(1);
    cut = [];
    expect(skillFromFiles({ 'SKILL.md': '---\nname: my-skill\ndescription: d\n---\nDo it.', 'a.md': long }, '', cut).cut).toBeUndefined();
    expect(cut[0]).toMatch(/^a\.md/);
    const ctx = { settings: { agentSkills: [] } };
    expect((await runSkillTool('save_skill', { name: 'my-skill', description: 'd', instructions: 'i', files }, ctx)).result).toContain('Too long, so cut: big.md');
    expect((await runSkillTool('edit_skill', { name: 'my-skill', files: [files[1]] }, ctx)).result).not.toContain('cut');
  });
});

it('a text too long for the clipboard: the result says how much of it is there', async () => {
  let got = '';
  const ctx = { ask: async (_, o) => o[0], phoneCtl: { control: async (o) => ((got = o.text), {}) }, convId: 'c-612' };
  const r = await runPhoneCtlTool('phone_control', { action: 'clipboard_set', text: 'y'.repeat(100001) }, ctx);
  expect(got.length).toBe(100000);
  expect(r.result).toMatch(/only the first 100000 of 100001 characters/);
  expect(r.display.path).toContain('cut');
});

it('search_chats: a search by meaning that failed is not told as "nothing found"', async () => {
  const run = (semantic) => runTool({ id: 'x', name: 'search_chats', arguments: '{"query":"boats"}' }, { enabled: { python: true }, settings: {}, convId: 'c', chats: { list: () => [], semantic } });
  const bad = (await run(async () => Promise.reject(new Error('model gone')))).result;
  expect(bad).toMatch(/No earlier chat mentions "boats"/);
  expect(bad).toMatch(/Only the exact words were searched: the search by meaning failed \(model gone\)/);
  expect((await run(async () => [])).result).not.toMatch(/failed/);
});
