import { describe, it, expect } from 'vitest';
import { runCreatorTool } from '../../src/creatortools.js';
import { applyCastChanges } from '../../src/rppics.js';
import { planLoreEdit } from '../../src/editpersona.js';
import { newEntry } from '../../src/lore.js';
import { todoNotes, cleanTodos } from '../../src/plantools.js';

// decision 529 (owner: "you can only add cast but you can't edit existing, remove a cast. You need to resend all")
const cur = {
  id: 'c1',
  name: 'Alex',
  character: true,
  card: { name: 'Alex', description: 'd', first_mes: 'Hi' },
  look: { cast: [{ name: 'Ren', words: '1boy, grey hoodie', pics: ['art:a', 'art:b'] }, { name: 'Mio', words: '1girl, red scarf', seed: 7 }, { name: 'Kai', words: '1boy, tall' }] },
};
const mkCtx = () => {
  const calls = [];
  return {
    calls,
    userImage: (n) => (n === 1 ? 'data:image/png;base64,AAAA' : null),
    ask: async (q) => (calls.push(['ask', q]), 'Change it'),
    creator: { find: () => cur, read: () => cur, edit: async (id, ch) => calls.push(['edit', id, ch]) },
  };
};

describe('edit_persona look.cast_changes', () => {
  it('changes one person, renames, takes one out and adds pictures – the rest of the cast is not sent', async () => {
    const ctx = mkCtx();
    const r = await runCreatorTool('edit_persona', { persona: 'Alex', look: { cast_changes: [{ name: 'Ren', remove_pictures: [2], add_pictures: [{ image: 1 }], main_picture: 3 }, { name: 'mio', rename_to: 'Mia', appearance: '1girl, blue scarf', seed: null }, { name: 'Kai', remove: true }, { name: 'Zed', appearance: '1boy, eyepatch' }] } }, ctx);
    expect(r.ok).toBe(true);
    const ask = ctx.calls.find((c) => c[0] === 'ask')[1];
    expect(ask).toContain('Cast changes: Ren (+1 picture, −1 picture, main picture 3); mio (appearance, seed, renamed Mia); Kai taken out; Zed added (not in the cast before) (appearance)');
    expect(r.result).toContain('Cast changes: Ren (+1 picture');
    const look = ctx.calls.find((c) => c[0] === 'edit')[2].look;
    expect(look.cast).toBeUndefined(); // nothing to resend
    expect(look.castChanges[0]).toEqual({ name: 'Ren', set: {}, pics: { add: ['data:image/png;base64,AAAA'], remove: [2], main: 3 } });
    // what the app does with it
    const { cast, picOps } = applyCastChanges(cur.look.cast, look.castChanges);
    expect(cast).toEqual([{ name: 'Ren', words: '1boy, grey hoodie', pics: ['art:a', 'art:b'] }, { name: 'Mia', words: '1girl, blue scarf' }, { name: 'Zed', words: '1boy, eyepatch' }]);
    expect(picOps).toEqual([{ name: 'Ren', add: ['data:image/png;base64,AAAA'], remove: [2], main: 3 }]);
    expect(cur.look.cast).toHaveLength(3); // the card's own look is untouched until it is saved
  });
  it('a name not in the cast is said; a field it does not have is named; a change without a name is refused', async () => {
    const ctx = mkCtx();
    const r = await runCreatorTool('edit_persona', { persona: 'Alex', look: { cast_changes: [{ name: 'Nobody', remove: true }, { name: 'Ren', mood: 'x' }] } }, ctx);
    expect(r.result).toContain('Nobody – not in the cast, nothing to take out');
    expect(r.result).toContain('Not used (no such cast field): mood');
    await expect(runCreatorTool('edit_persona', { persona: 'Alex', look: { cast_changes: [{ appearance: 'x' }] } }, mkCtx())).rejects.toThrow(/cast_changes\[0\]: name is required/);
  });
  it('a renamed person keeps their pictures; "" clears a field', () => {
    const { cast } = applyCastChanges(cur.look.cast, [{ name: 'Ren', set: { words: '' }, rename: 'Renji' }]);
    expect(cast[0]).toEqual({ name: 'Renji', pics: ['art:a', 'art:b'] });
  });
});

describe('results say what happened (decision 529 audit)', () => {
  it('edit_lorebook: an update says which fields changed, or that nothing did; add takes secondary keys and off', () => {
    const entries = [{ ...newEntry(), name: 'Library', keys: ['library'], content: 'Old.' }];
    const r = planLoreEdit(entries, { update: [{ entry: 'library', content: 'Old.' }], add: [{ keys: 'tower', secondary_keys: 'night, moon', content: 'A tower.', enabled: false }] }, newEntry);
    expect(r.changed[0]).toMatch(/^“library” unchanged/);
    expect(r.changed[1]).toBe('added “tower” (off)');
    expect(r.entries[1].secondaryKeys).toEqual(['night', 'moon']);
    const u = planLoreEdit(entries, { update: [{ entry: 'library', content: 'New.' }] }, newEntry);
    expect(u.changed[0]).toMatch(/^updated “library” \(.*content/);
  });
  it('todo_write: items it left out or changed are said', () => {
    const sent = [{ text: '' }, { text: 'a', status: 'doing' }, { text: 'b', status: 'in_progress' }, { text: 'c', status: 'in_progress' }, { text: 'x'.repeat(250) }];
    const n = todoNotes(sent, cleanTodos(sent));
    expect(n).toContain('1 item without text left out');
    expect(n).toContain('1 item cut to 200 characters');
    expect(n).toContain('status "doing" read as pending');
    expect(n).toContain('1 more in_progress set to pending');
    expect(todoNotes([{ text: 'a', status: 'done' }], cleanTodos([{ text: 'a', status: 'done' }]))).toBe('');
  });
  it('save_persona names toolset groups that do not exist', async () => {
    const calls = [];
    const ctx = { ask: async (q) => (calls.push(q), 'Add it'), creator: { find: () => null, persona: async () => ({ updated: false }) } };
    const r = await runCreatorTool('save_persona', { name: 'Helper', prompt: 'x', toolset: ['web', 'magic'] }, ctx);
    expect(calls[0]).toContain('not tool groups, left out: magic');
    expect(r.ok).toBe(true);
  });
});

// decision 530: "Sometimes characters have titles. In the cast: Sasen Ashby. In the chat: captain Ashby"
describe('cast aliases', () => {
  it('are kept clean: a list or "a, b" text, not the name, no repeats, at most 8', async () => {
    const { cleanAliases, cleanCast } = await import('../../src/rppics.js');
    expect(cleanAliases('Captain Ashby, the captain, captain ashby, Sasen Ashby, x', 'Sasen Ashby')).toEqual(['Captain Ashby', 'the captain']);
    expect(cleanAliases(Array.from({ length: 12 }, (_, i) => `Alias ${i}`))).toHaveLength(8);
    expect(cleanCast([{ name: 'Sasen Ashby', aliases: ['Captain Ashby'], words: '1man' }])[0]).toEqual({ name: 'Sasen Ashby', aliases: ['Captain Ashby'], words: '1man' });
  });
  it('a picture that names them by a title draws them; the title word alone does not', async () => {
    const { picRequest } = await import('../../src/rppics.js');
    const people = [{ name: 'Alex', look: { words: '1girl, red coat', cast: [{ name: 'Sasen Ashby', aliases: ['Captain Ashby'], words: '1man, naval coat' }] } }];
    const r = picRequest({ prompt: 'captain ashby at the helm, storm' }, people);
    expect(r.who).toEqual(['Sasen Ashby']);
    expect(r.prompt).toContain('1man, naval coat');
    expect(picRequest({ prompt: 'the captain of another ship' }, people).who).toEqual([]);
  });
  // decision 557: a row with the card's own name holds that character's pictures; she is drawn with the card's look
  it("a cast row with the card's own name: the card's look draws her, not the row's", async () => {
    const { picRequest } = await import('../../src/rppics.js');
    const people = [{ name: 'Alex', look: { words: '1girl, red coat', cast: [{ name: 'alex', words: '' }, { name: 'Ren', words: '1boy' }] } }];
    const r = picRequest({ prompt: 'Alex in the rain' }, people);
    expect(r.who).toEqual(['Alex']);
    expect(r.prompt).toContain('1girl, red coat');
  });
  it('the tools take them in cast and cast_changes', async () => {
    const ctx = mkCtx();
    await runCreatorTool('edit_persona', { persona: 'Alex', look: { cast_changes: [{ name: 'Ren', aliases: 'Lieutenant Ren, the kid' }] } }, ctx);
    const look = ctx.calls.find((c) => c[0] === 'edit')[2].look;
    expect(look.castChanges[0].set).toEqual({ aliases: ['Lieutenant Ren', 'the kid'] });
    expect(ctx.calls.find((c) => c[0] === 'ask')[1]).toContain('Ren (other names)');
    expect(look.castIgnored).toBeUndefined();
    const c2 = mkCtx();
    await runCreatorTool('edit_persona', { persona: 'Alex', look: { cast: [{ name: 'Sasen Ashby', aliases: ['Captain Ashby'], appearance: '1man' }] } }, c2);
    expect(c2.calls.find((c) => c[0] === 'edit')[2].look.cast[0].aliases).toEqual(['Captain Ashby']);
  });
});
