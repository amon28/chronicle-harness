import { describe, it, expect } from 'vitest';
import { slugName, parseSkillMd, skillToMd, skillFromFiles, upsertSkill, editSkill } from '../../src/skills.js';
import { applyMemoryChanges, relevance, memoryBlock } from '../../src/memory.js';
import { runManageTool } from '../../src/managetools.js';
import { findPersona } from '../../src/findpersona.js';

// Decision 716 (area 06 looked at again). Each of these failed before it.
const none = { add: [], update: [], remove: [] };

describe('a SKILL.md as others write it', () => {
  it('with Windows line ends keeps its name and description', () => {
    const k = skillFromFiles({ 'SKILL.md': '---\r\nname: pdf-forms\r\ndescription: Fill PDF forms.\r\n  Use for forms.\r\n---\r\n\r\n# Steps\r\n1. Read\r\n' }, 'SKILL');
    expect(k).toMatchObject({ name: 'pdf-forms', description: 'Fill PDF forms. Use for forms.', instructions: '# Steps\n1. Read' });
  });
  it('reads quotes as YAML has them', () => {
    const d = (v) => parseSkillMd(`---\nname: a-b\ndescription: ${v}\n---\nx`).description;
    expect(d("'Use for the user''s forms'")).toBe("Use for the user's forms");
    expect(d('"Say \\"hi\\" first"')).toBe('Say "hi" first');
    expect(d('"Plain"')).toBe('Plain');
  });
  it('takes the outer quotes off also when there are others inside that YAML would not allow', () => {
    const d = (v) => parseSkillMd(`---\nname: a-b\ndescription: ${v}\n---\nx`).description;
    expect(d('"Use "strict" mode"')).toBe('Use "strict" mode');
    expect(d("'Don't use for forms'")).toBe("Don't use for forms");
    expect(d("'notes' or 'minutes'")).toBe("'notes' or 'minutes'");
  });
  it('a name cut at its longest has no hyphen at the end: it is looked up without one', () => {
    const n = slugName('a'.repeat(48) + ' b');
    expect(slugName(n)).toBe(n);
  });
  it('a description that begins and ends with a quoted word comes back whole', () => {
    const k = { name: 'a-b', description: '"notes" or "minutes"', instructions: 'x' };
    expect(parseSkillMd(skillToMd(k)).description).toBe(k.description);
  });
});

describe('a description that is too long', () => {
  const long = 'word '.repeat(200).trim();
  it('is not cut without a word', () => {
    const cut = [];
    const list = [];
    upsertSkill(list, { name: 'long-one', description: long, instructions: 'x' }, 'agent', cut);
    expect(cut.join()).toMatch(/description .*600/);
    const again = [];
    editSkill(list, { name: 'long-one', description: long }, again);
    expect(again.join()).toMatch(/description .*600/);
  });
});

describe('learned changes', () => {
  it('a change of only a sign is a change: C++ is not C#', () => {
    const list = [{ id: 'm1', text: 'Alex writes C++.', scope: 'p' }];
    expect(applyMemoryChanges(list, { ...none, update: [{ id: 'm1', text: 'Alex writes C#.' }] }, 'c', 'p')).toEqual(['Updated: Alex writes C#.']);
    expect(applyMemoryChanges(list, { ...none, add: ['Alex writes C++'] }, 'c', 'p')).toEqual(['Learned: Alex writes C++']);
    expect(applyMemoryChanges(list, { ...none, add: ['alex writes, C++!'] }, 'c', 'p')).toEqual([]);
  });
  it('vowel signs are part of a word', () => {
    const list = [{ id: 'm1', text: 'राम', scope: 'p' }];
    expect(applyMemoryChanges(list, { ...none, update: [{ id: 'm1', text: 'रोम' }] }, 'c', 'p')).toEqual(['Updated: रोम']);
  });
});

describe('words of other languages', () => {
  const fits = (fact, said) => !!relevance([{ id: 'm', text: fact }], said)[0];
  it('Hindi, whose vowels are signs on the letters', () => {
    expect(fits('राम के पास बिल्ली है', 'मेरी बिल्ली बीमार दिखती')).toBe(true);
    expect(fits('राम के पास बिल्ली है', 'चाय गरम करो')).toBe(false);
  });
  it('Korean words of two letters, with or without a particle', () => {
    expect(fits('알렉스는 커피를 좋아한다', '커피 한 잔 어때?')).toBe(true);
    expect(fits('알렉스는 커피를 좋아한다', '고양이가 아파')).toBe(false);
  });
  it('written with or without its accents, and either way of storing them', () => {
    expect(fits('Alex runs a café in Málaga', 'the cafe needs a sign')).toBe(true);
    expect(fits('Alex likes the café', 'cafe\u0301 au lait')).toBe(true);
  });
});

describe('words that say nothing', () => {
  const fits = (fact, said) => !!relevance([{ id: 'm', text: fact }], said)[0];
  it('“thé” is tea, not “the”', () => {
    expect(fits('Alex aime le thé vert', 'un thé, merci')).toBe(true);
    expect(fits('the big one', 'where is the dog')).toBe(false);
  });
  it('Korean “I” and “my” fit nothing', () => {
    for (const w of ['나는', '저는', '내가', '제가', '나도', '나의', '저에게']) expect(fits(`${w} 커피를 좋아한다`, `${w} 고양이가 아파`)).toBe(false);
  });
});

describe('the memory tool', () => {
  const ctx = (memories, more = {}) => ({ settings: { memories }, save() {}, personaId: 'p', personaName: () => 'Pia', convId: 'c1', ...more });
  it('an edited memory is found by its new words, and a text that is too long is said to be cut', async () => {
    const m = { id: 'm1', text: 'old', scope: 'global', vec: 'AAAA' };
    const long = 'word '.repeat(100).trim();
    const r = await runManageTool('memory', { action: 'edit', id: 'm1', text: long }, ctx([m]));
    expect(m.vec).toBeUndefined();
    expect(r.result).toMatch(/300 of 499 characters/);
    const a = await runManageTool('memory', { action: 'add', text: long.replaceAll('word', 'other') }, ctx([]));
    expect(a.result).toMatch(/300 of 599 characters/);
    const short = await runManageTool('memory', { action: 'add', text: 'short one' }, ctx([]));
    expect(short.result).not.toMatch(/characters/);
  });
  it('what a character notes in a roleplay is sent there', async () => {
    const c = ctx([], { rp: true });
    await runManageTool('memory', { action: 'add', scope: 'this_persona', text: 'The bridge is broken' }, c);
    expect(memoryBlock(c.settings.memories, 'p', 'c1', { rp: true })).toContain('The bridge is broken');
    expect(memoryBlock(c.settings.memories, 'p', 'c2', { rp: true })).toBe('');
  });
  it('in a roleplay, “already there” is only what that roleplay gets', async () => {
    const list = [
      { id: 'g', text: 'The bridge is broken', scope: 'global', source: 'manual' },
      { id: 's', text: 'The bridge is broken', scope: 'p', source: 'assistant' }, // stranded: no roleplay gets it
      { id: 'o', text: 'The bridge is broken', scope: 'p', conv: 'c2', source: 'learned' },
    ];
    const add = (c) => runManageTool('memory', { action: 'add', scope: 'this_persona', text: 'The bridge is broken' }, c);
    const c = ctx(list, { rp: true });
    expect((await add(c)).result).toMatch(/^Remembered/);
    expect(memoryBlock(c.settings.memories, 'p', 'c1', { rp: true })).toContain('The bridge is broken');
    expect((await add(c)).result).toMatch(/already there/);
  });
  it('in a roleplay, lists what that roleplay may know, and changes nothing of another one', async () => {
    const list = [
      { id: 'g', text: 'everyone fact', scope: 'global', source: 'manual' },
      { id: 'h', text: 'hand fact', scope: 'p', source: 'manual' },
      { id: 'a', text: 'here fact', scope: 'p', conv: 'c1', source: 'learned' },
      { id: 'n', text: 'here notes', scope: 'p', conv: 'c1', kind: 'event', rp: true },
      { id: 'b', text: 'other fact', scope: 'p', conv: 'c2', source: 'learned' },
    ];
    const c = ctx(list, { rp: true });
    const see = async (scope) => (await runManageTool('memory', { action: 'list', scope }, c)).result.match(/(hand|here|other|everyone) (fact|notes)/g);
    expect(await see()).toEqual(['hand fact', 'here fact', 'here notes']);
    expect(await see('this_persona')).toEqual(['hand fact', 'here fact', 'here notes']);
    expect(await see('all')).not.toContain('other fact');
    await expect(runManageTool('memory', { action: 'forget', id: 'b' }, c)).rejects.toThrow(/No memory with id/);
    expect((await runManageTool('memory', { action: 'list' }, ctx(list))).result).toContain('everyone fact'); // an assistant's list: as before
  });
  it('is searched without minding accents', async () => {
    const r = await runManageTool('memory', { action: 'list', query: 'malaga' }, ctx([{ id: 'm1', text: 'Lives in Málaga', scope: 'global' }]));
    expect(r.result).toContain('Lives in Málaga');
  });
});

describe('a persona by its name', () => {
  it('is found with an emoji in it, too', () => {
    const l = [{ id: '1', name: 'Vega ❤️' }, { id: '2', name: 'Dr ⚔️ Kael' }];
    expect(findPersona(l, 'Vega').persona?.id).toBe('1');
    expect(findPersona(l, 'dr kael').persona?.id).toBe('2');
  });
  it('is not mixed up with another one whose vowel signs differ', () => {
    const l = [{ id: '1', name: 'राम' }, { id: '2', name: 'रोमा' }];
    expect(findPersona(l, 'रोम').persona?.id).not.toBe('1');
    expect(findPersona(l, 'राम').persona?.id).toBe('1');
  });
});
