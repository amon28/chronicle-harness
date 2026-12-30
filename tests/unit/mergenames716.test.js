import { describe, it, expect } from 'vitest';
import './helpers/fakeidb.js';
import { applyBackup } from '../../src/backup.js';
import { addBuiltinSkills, editSkill } from '../../src/skills.js';

// Decision 716: another phone's backup, merged: skills and saved tools are called by their name.
const ls = new Map();
globalThis.localStorage = { get length() { return ls.size; }, key: (i) => [...ls.keys()][i], getItem: (k) => ls.get(k) ?? null, setItem: (k, v) => void ls.set(k, String(v)), removeItem: (k) => void ls.delete(k) };
const merge = async (current, theirs) => (await applyBackup({ data: { settings: theirs, conversations: [] }, ws: {} }, 'merge', { personas: [], memories: [], ...current })).settings;
const phone = (skills = []) => {
  const s = { agentSkills: skills };
  addBuiltinSkills(s);
  return s;
};
const skill = (id, name, instructions) => ({ id, name, description: 'd', instructions, files: {}, enabled: true });

describe('Merge of another phone’s backup', () => {
  it('does not double the skills that came with the app, nor the same one of yours', async () => {
    const s = await merge(phone([skill('a1', 'notes', 'x')]), phone([skill('b1', 'notes', 'x')]));
    const names = s.agentSkills.map((k) => k.name);
    expect(names).toHaveLength(new Set(names).size);
    expect(s.agentSkills.find((k) => k.name === 'notes').id).toBe('a1');
  });
  it('a different one of the same name comes in under another name, once', async () => {
    const theirs = phone([skill('b1', 'notes', 'theirs')]);
    const one = await merge(phone([skill('a1', 'notes', 'mine')]), theirs);
    const two = await merge(one, theirs);
    for (const s of [one, two]) expect(s.agentSkills.filter((k) => k.name.startsWith('notes')).map((k) => [k.name, k.instructions])).toEqual([['notes', 'mine'], ['notes-2', 'theirs']]);
  });
  const PLAY = 'chronicle-playbook';
  const edited = (text, more = {}) => {
    const s = phone();
    Object.assign(s.agentSkills.find((k) => k.name === PLAY), { instructions: text, updatedAt: Date.now() + 90000, ...more });
    return s;
  };
  const plays = (s) => s.agentSkills.filter((k) => k.name.startsWith(PLAY)).map((k) => [k.name, k.instructions.slice(0, 20)]);
  it('one of the app’s own that you edited there takes the place of an untouched one here', async () => {
    const mine = phone();
    const id = mine.agentSkills.find((k) => k.name === PLAY).id;
    const theirs = edited('My own rules.');
    const one = await merge(mine, theirs);
    for (const s of [one, await merge(one, theirs)]) expect(plays(s)).toEqual([[PLAY, 'My own rules.']]);
    expect(one.agentSkills.find((k) => k.name === PLAY).id).toBe(id);
    expect(addBuiltinSkills(one)).toBe(false); // the next start does not write over it
  });
  it('… only its description, or a file added to it, too', async () => {
    const d = phone();
    d.agentSkills.find((k) => k.name === PLAY).description = 'When I say so.';
    expect((await merge(phone(), d)).agentSkills.find((k) => k.name === PLAY).description).toBe('When I say so.');
    const f = phone();
    f.agentSkills.find((k) => k.name === PLAY).files = { 'mine.md': 'x' };
    expect((await merge(phone(), f)).agentSkills.find((k) => k.name === PLAY).files).toEqual({ 'mine.md': 'x' });
  });
  it('… edited on both phones: both are there, and the second one is yours', async () => {
    const mine = edited('Edited here.');
    const s = await merge(mine, edited('Edited there.'));
    expect(plays(s)).toEqual([[PLAY, 'Edited here.'], [`${PLAY}-2`, 'Edited there.']]);
    expect(s.agentSkills.find((k) => k.name === `${PLAY}-2`)).not.toMatchObject({ source: 'builtin' });
    expect(plays(await merge(mine, phone()))).toEqual([[PLAY, 'Edited here.']]); // an untouched one there changes nothing
  });
  it('one of a pack that you edited there comes in under another name, as yours', async () => {
    const p = (id, text) => ({ ...skill(id, 'draw', text), pack: 'pk', packKey: 'agentSkills:draw' });
    const s = await merge({ agentSkills: [p('a', 'as it came')] }, { agentSkills: [p('b', 'edited')] });
    expect(s.agentSkills.map((k) => [k.name, k.instructions, k.pack])).toEqual([['draw', 'as it came', 'pk'], ['draw-2', 'edited', undefined]]);
    expect((await merge({ agentSkills: [p('a', 'x')] }, { agentSkills: [p('b', 'x')] })).agentSkills).toHaveLength(1);
  });
  it('a long name cut at a hyphen can still be called', async () => {
    const long = `${'a'.repeat(35)}-notes`;
    const s = await merge({ agentSkills: [skill('a', long, 'mine')] }, { agentSkills: [skill('b', long, 'theirs')] });
    expect(editSkill(s.agentSkills, { name: s.agentSkills[1].name, instructions: 'new' }).skill.id).toBe('b');
  });
  it('two saved tools with one code and other parameters are two', async () => {
    const tool = (id, parameters) => ({ id, name: 'count_words', description: 'd', code: 'A', parameters, enabled: true });
    expect((await merge({ skills: [tool('a', { x: 1 })] }, { skills: [tool('b', { y: 1 })] })).skills).toHaveLength(2);
  });
  it('two saved tools never have one name', async () => {
    const tool = (id, code) => ({ id, name: 'count_words', description: 'd', code, enabled: true });
    expect((await merge({ skills: [tool('a', 'A')] }, { skills: [tool('b', 'B')] })).skills.map((k) => k.name)).toEqual(['count_words', 'count_words_2']);
    expect((await merge({ skills: [tool('a', 'A')] }, { skills: [tool('b', 'A')] })).skills).toHaveLength(1);
  });
});
