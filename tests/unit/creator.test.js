import { describe, it, expect } from 'vitest';
import { runCreatorTool } from '../../src/creatortools.js';
import { toolDefs } from '../../src/tools.js';

const mkCtx = (answer = 'Add it') => {
  const calls = [];
  return {
    calls,
    ask: async (q) => (calls.push(['ask', q]), answer),
    creator: {
      character: async (c, img, rep, ts) => (calls.push(['character', c, rep, ts]), { name: c.data.name, updated: !!rep, lorebook: c.data.character_book ? c.data.character_book.entries.length : 0 }),
      lorebook: async (n, j, a) => (calls.push(['lorebook', n, a]), { entries: j.entries.length, attached: a }),
      persona: async (p) => (calls.push(['persona', p]), { updated: !!p.id }),
      find: (q, kind) => {
        const all = [{ id: 'persona-maker', name: 'Persona Maker', builtin: true, character: false }, { id: 'p_chat', name: 'Vega', builtin: false, character: false }, { id: 'p_mira', name: 'Vega', builtin: false, character: true }, { id: 'p_mira2', name: 'Mira', builtin: false, character: true }];
        if (q === 'Both') return { ambiguous: ['Mira A', 'Mira B'] };
        const pool = all.filter((x) => (kind === 'character' ? x.character : kind === 'persona' ? !x.character : true));
        const hit = pool.filter((x) => x.id === q || x.name === q);
        return hit.length === 1 ? hit[0] : null;
      },
      list: () => [{ id: 'persona-maker', name: 'Persona Maker', kind: 'persona', builtin: true, description: 'helps', lorebook: '' }, { id: 'p_mira', name: 'Vega', kind: 'character', builtin: false, description: '', lorebook: '' }],
      read: (q) => (q === 'Persona Maker' ? { id: 'persona-maker', name: 'Persona Maker', prompt: 'You are the Persona Maker.' } : null),
    },
  };
};
const card = { name: 'Mira', description: 'A tall archivist with ink-stained fingers.', first_mes: 'Hello.', character_book: { entries: [{ keys: ['library'], content: 'The library is old.' }] } };

describe('creator tools', () => {
  it('are offered only when enabled', () => {
    expect(toolDefs({ creator: true }).map((t) => t.function.name)).toEqual(expect.arrayContaining(['save_character', 'save_lorebook', 'save_persona']));
    expect(toolDefs({ creator: false }).map((t) => t.function.name)).not.toContain('save_character');
  });
  it('asks first and wraps a flat card into chara_card_v2', async () => {
    const ctx = mkCtx();
    const r = await runCreatorTool('save_character', { card: JSON.stringify(card) }, ctx);
    expect(r.ok).toBe(true);
    expect(ctx.calls[0][1]).toContain('Mira');
    expect(ctx.calls[0][1]).toContain('lorebook with 1 entries');
    expect(ctx.calls[1][1].spec).toBe('chara_card_v2');
    expect(r.result).toContain('1-entry lorebook');
  });
  it('adds nothing when the user declines, and passes their feedback on', async () => {
    const ctx = mkCtx('make her older');
    const r = await runCreatorTool('save_character', { card }, ctx);
    expect(r.ok).toBe(false);
    expect(r.result).toContain('make her older');
    expect(ctx.calls.some((c) => c[0] === 'character')).toBe(false);
  });
  it('is told when the card is there already, and the user is not asked (decision 746)', async () => {
    const ctx = mkCtx();
    ctx.creator.already = async (c) => (c.data.name === 'Mira' ? { id: 'p_1', name: 'Mira' } : null);
    const r = await runCreatorTool('save_character', { card }, ctx);
    expect(r.result).toMatch(/^Nothing was added: the user already has “Mira” \(p_1\)/);
    expect(ctx.calls).toEqual([]);
    ctx.creator.character = async () => ({ here: true, id: 'p_2', name: 'Bo' }); // made while the user was being asked
    expect((await runCreatorTool('save_character', { card: { ...card, name: 'Bo' } }, ctx)).result).toContain('already has “Bo” (p_2)');
  });
  it('replacing a character names the words of yours that go (decision 746)', async () => {
    const asked = async (lost) => {
      const ctx = mkCtx();
      Object.assign(ctx.creator, { find: () => ({ id: 'p_1', name: 'Mira', character: true }), ...(lost === undefined ? {} : { overwrites: async () => lost }) });
      await runCreatorTool('save_character', { card, replace: 'Mira' }, ctx);
      return ctx.calls.find((c) => c[0] === 'ask')[1];
    };
    expect(await asked(['first message', '1 lorebook entry of your own'])).toMatch(/^Replace the character “Mira” \(keeps its place in your list\)\?\n\nThis overwrites what was changed in it since it was imported: first message, 1 lorebook entry of your own\.\n\nA tall archivist/);
    expect(await asked(null)).toContain('What you changed in it yourself is overwritten too.');
    for (const none of [[], undefined]) expect(await asked(none)).toMatch(/^Replace the character “Mira” \(keeps its place in your list\)\?\n\nA tall archivist/);
  });
  it('uses a picture the user sent when asked, and says so when there is none', async () => {
    const ctx = mkCtx();
    ctx.userImage = (n) => (n === 1 ? 'data:image/png;base64,AAAA' : null);
    const r = await runCreatorTool('save_character', { card, image: 1 }, ctx);
    expect(ctx.calls.find((c) => c[0] === 'ask')[1]).toContain('the picture you sent');
    expect(r.result).toContain('the picture they sent');
    await expect(runCreatorTool('save_persona', { name: 'X', prompt: 'You are x.', image: 3 }, ctx)).rejects.toThrow('3 images');
  });
  // decision 311: a picture the assistant made or cropped itself – a file, not one the user sent
  it('uses a picture file the assistant made (image_path), and says clearly when it cannot be read', async () => {
    const ctx = mkCtx();
    const asked = [];
    const deps = { imageFile: async (p) => (asked.push(p), p === 'images/avatar.png' ? 'data:image/png;base64,BBBB' : Promise.reject(new Error(`${p}: not found in the workspace.`))) };
    const r = await runCreatorTool('save_persona', { name: 'Nova', prompt: 'You are Nova.', image_path: 'images/avatar.png' }, ctx, deps);
    expect(asked).toEqual(['images/avatar.png']);
    expect(ctx.calls.find((c) => c[0] === 'ask')[1]).toContain('with the picture avatar.png');
    expect(ctx.calls.find((c) => c[0] === 'persona')[1].image).toBe('data:image/png;base64,BBBB');
    expect(r.ok).toBe(true);
    // image_path wins over image, and a character gets it too
    ctx.userImage = () => 'data:image/png;base64,AAAA';
    const c = await runCreatorTool('save_character', { card, image: 1, image_path: 'images/avatar.png' }, ctx, deps);
    expect(c.result).toContain('the picture avatar.png');
    // a file that is not there: an error naming it, and nothing saved
    const before = ctx.calls.length;
    await expect(runCreatorTool('save_persona', { name: 'Nova', prompt: 'x', image_path: 'crop.png' }, ctx, deps)).rejects.toThrow('crop.png: not found');
    expect(ctx.calls.length).toBe(before);
    // where no file can be read, it says to use a sent picture instead
    await expect(runCreatorTool('save_persona', { name: 'Nova', prompt: 'x', image_path: 'a.png' }, ctx)).rejects.toThrow('use image');
    // all three tools offer it
    const defs = toolDefs({ creator: true });
    for (const n of ['save_persona', 'save_character', 'edit_persona']) expect(defs.find((t) => t.function.name === n).function.parameters.properties.image_path).toBeTruthy();
  });
  it('lists and reads what exists, so the assistant can change it', async () => {
    const ctx = mkCtx();
    expect((await runCreatorTool('list_personas', {}, ctx)).result).toContain('persona-maker · Persona Maker · persona · built-in');
    expect((await runCreatorTool('read_persona', { persona: 'Persona Maker' }, ctx)).result).toContain('You are the Persona Maker');
    await expect(runCreatorTool('read_persona', { persona: 'Nobody' }, ctx)).rejects.toThrow('No persona or character called "Nobody". There are: Persona Maker (persona-maker); Vega (p_mira).');
  });
  it('updates an existing (even built-in) persona in place instead of copying it', async () => {
    const ctx = mkCtx();
    const r = await runCreatorTool('save_persona', { name: 'Persona Maker', prompt: 'You are better.' }, ctx);
    expect(ctx.calls.find((c) => c[0] === 'ask')[1]).toContain('Update the persona');
    expect(ctx.calls.find((c) => c[0] === 'ask')[1]).toContain('built-in');
    expect(ctx.calls.find((c) => c[0] === 'persona')[1].id).toBe('persona-maker');
    expect(r.result).toContain('Updated');
  });
  it('replaces an existing character when asked, and refuses to mistake a character for a persona', async () => {
    const ctx = mkCtx();
    const r = await runCreatorTool('save_character', { card, replace: 'Vega' }, ctx);
    expect(ctx.calls.find((c) => c[0] === 'character')[2]).toBe('p_mira'); // the roleplay one, though a chat persona has the same name
    expect(ctx.calls.find((c) => c[0] === 'ask')[1]).toContain('Replace the character');
    expect(r.result).toContain('Updated Mira');
    // and the chat persona with the same name is updated by save_persona, without tripping over the character
    const sp = await runCreatorTool('save_persona', { name: 'Vega', prompt: 'x' }, ctx);
    expect(ctx.calls.filter((c) => c[0] === 'persona').at(-1)[1].id).toBe('p_chat');
    expect(sp.result).toContain('Updated');
    await expect(runCreatorTool('save_persona', { id: 'p_mira', name: 'Vega', prompt: 'x' }, ctx)).rejects.toThrow('save_character');
    await expect(runCreatorTool('save_character', { card, replace: 'Nobody' }, ctx)).rejects.toThrow('Existing characters: Vega (p_mira)');
    await expect(runCreatorTool('save_character', { card, replace: 'Both' }, ctx)).rejects.toThrow('matches several: Mira A, Mira B');
  });
  it('rejects cards without a name or description, and bad JSON', async () => {
    await expect(runCreatorTool('save_character', { card: { description: 'x' } }, mkCtx())).rejects.toThrow('name');
    await expect(runCreatorTool('save_character', { card: { name: 'A' } }, mkCtx())).rejects.toThrow('description');
    await expect(runCreatorTool('save_character', { card: '{nope' }, mkCtx())).rejects.toThrow('JSON');
  });
  it('saves a lorebook and a persona after approval', async () => {
    const ctx = mkCtx();
    const lb = await runCreatorTool('save_lorebook', { name: 'World', lorebook: { entries: [{ keys: ['a'], content: 'b' }] }, attach_to: 'Mira' }, ctx);
    expect(lb.result).toContain('attached it to Mira');
    const p = await runCreatorTool('save_persona', { name: 'Coach', prompt: 'You are a coach.' }, ctx);
    expect(p.result).toContain('Added the persona');
    await expect(runCreatorTool('save_lorebook', { name: 'x', lorebook: { entries: [] } }, ctx)).rejects.toThrow('no entries');
  });
  it('assign tools: on/off and only the groups it needs, shown in the approval', async () => {
    const ctx = mkCtx();
    await runCreatorTool('save_persona', { name: 'Writer', prompt: 'You write.', tools: true, toolset: ['web', 'files', 'bogus'] }, ctx);
    expect(ctx.calls.find((c) => c[0] === 'ask')[1]).toContain('tools on, tools: web, files (not tool groups, left out: bogus');
    expect(ctx.calls.find((c) => c[0] === 'persona')[1]).toMatchObject({ tools: true, toolset: ['web', 'files'] });
    const c2 = mkCtx();
    await runCreatorTool('save_character', { card, tools: false, toolset: [] }, c2);
    expect(c2.calls.find((c) => c[0] === 'character')[3]).toEqual({ tools: false, toolset: [] });
    const c3 = mkCtx();
    await runCreatorTool('save_persona', { name: 'Plain', prompt: 'x' }, c3);
    expect(c3.calls.find((c) => c[0] === 'persona')[1]).toMatchObject({ tools: undefined, toolset: undefined });
  });
  it('edit_persona changes one field and leaves the rest; edit_lorebook adds/updates/removes entries', async () => {
    const ctx = mkCtx('Change it');
    ctx.creator.read = () => ({ id: 'p_mira2', name: 'Mira', character: true, card: { name: 'Mira', description: 'She is 25.', first_mes: 'Hi.' } });
    ctx.creator.edit = async (id, ch) => ctx.calls.push(['edit', id, ch]);
    const r = await runCreatorTool('edit_persona', { persona: 'Mira', edits: [{ old_text: '25', new_text: '40' }], toolset: [] }, ctx);
    expect(r.ok).toBe(true);
    expect(ctx.calls.find((c) => c[0] === 'ask')[1]).toContain('description (1 edit)');
    const ed = ctx.calls.find((c) => c[0] === 'edit');
    expect(ed[1]).toBe('p_mira2');
    expect(ed[2].card).toEqual({ name: 'Mira', description: 'She is 40.', first_mes: 'Hi.' });
    expect(ed[2].toolset).toEqual([]);
    const c2 = mkCtx('Change it');
    c2.creator.findLorebook = () => ({ id: 'lb1', name: 'World', entries: [{ name: 'Sea', keys: ['sea'], content: 'Salty.' }] });
    c2.creator.setLoreEntries = async (id, e) => c2.calls.push(['lore', id, e]);
    const r2 = await runCreatorTool('edit_lorebook', { lorebook: 'World', add: [{ keys: ['moon'], content: 'Two moons.' }], update: [{ entry: 'sea', content: 'Very salty.' }] }, c2);
    expect(r2.result).toContain('now has 2 entries');
    expect(c2.calls.find((c) => c[0] === 'lore')[2].map((e) => e.content)).toEqual(['Very salty.', 'Two moons.']);
  });
  it('a name that fits several is answered with them; a change says when it shows; a long read is cut with a marker (decision 270)', async () => {
    const ctx = mkCtx('Change it');
    await expect(runCreatorTool('read_persona', { persona: 'Both' }, ctx)).rejects.toThrow('"Both" fits several: Mira A; Mira B. Use the exact name or the id.');
    ctx.creator.read = () => ({ id: 'p_mira2', name: 'Mira', character: true, card: { name: 'Mira', description: 'She is 25.', first_mes: 'Hi.' } });
    ctx.creator.edit = async () => {};
    const r = await runCreatorTool('edit_persona', { persona: 'Mira', set: { first_mes: 'Welcome back.' } }, ctx);
    expect(r.result).toMatch(/When it shows: the greetings are used by chats started from now on \(a chat already going keeps the first message it opened with\)\.$/);
    const d = await runCreatorTool('edit_persona', { persona: 'Mira', edits: [{ old_text: '25', new_text: '40' }] }, ctx);
    expect(d.result).toMatch(/When it shows: the rest applies to every chat with it from its next reply\.$/);
    ctx.creator.read = () => ({ id: 'p', name: 'Long', prompt: 'x'.repeat(30000) });
    const long = await runCreatorTool('read_persona', { persona: 'Long' }, ctx);
    expect(long.result).toMatch(/\n… \[cut: \d+ more characters – ask for one field/);
  });
  it('edit_persona delete asks and refuses built-ins; edit_lorebook delete asks', async () => {
    const ctx = mkCtx('Delete it');
    ctx.creator.read = (q) => (q === 'Persona Maker' ? { id: 'persona-maker', name: 'Persona Maker', builtin: true } : { id: 'p9', name: 'Old', character: true, card: {} });
    ctx.creator.remove = async (id) => ctx.calls.push(['remove', id]);
    await expect(runCreatorTool('edit_persona', { persona: 'Persona Maker', delete: true }, ctx)).rejects.toThrow(/built in/);
    const r = await runCreatorTool('edit_persona', { persona: 'Old', delete: true }, ctx);
    expect(r.result).toBe('Deleted “Old”.');
    expect(ctx.calls).toContainEqual(['remove', 'p9']);
    ctx.creator.findLorebook = () => ({ id: 'lb1', name: 'World', entries: [] });
    ctx.creator.removeLorebook = async (id) => ctx.calls.push(['rmlb', id]);
    await runCreatorTool('edit_lorebook', { lorebook: 'World', delete: true }, ctx);
    expect(ctx.calls).toContainEqual(['rmlb', 'lb1']);
  });
});

// Decision 266: read_persona can show the assistant the persona's picture (card art, else avatar)
describe('read_persona with its picture', async () => {
  const { runCreatorTool } = await import('../../src/creatortools.js');
  const png = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
  const creator = (pic) => ({ read: () => ({ id: 'p1', name: 'Lia', character: true, card: { name: 'Lia' } }), picture: async () => pic });
  const shrinkImage = async (bytes) => `shrunk:${bytes.length}`;
  it('a model that can see pictures gets the card art as an image', async () => {
    const r = await runCreatorTool('read_persona', { persona: 'Lia', picture: true }, { creator: creator({ url: png, kind: 'card art' }), vision: true }, { shrinkImage });
    expect(r.images).toEqual([{ path: 'Lia – card art', url: 'shrunk:70' }]);
    expect(r.result).toContain('is shown to you in the next message');
  });
  it('a model that cannot gets it described by one that can', async () => {
    const asked = [];
    const describeImages = async (imgs, q) => (asked.push([imgs, q]), { text: 'Long silver hair, a wide white witch hat.', model: 'kimi-k3' });
    const r = await runCreatorTool('read_persona', { persona: 'Lia', picture: true }, { creator: creator({ url: png, kind: 'avatar' }), vision: false, describeImages }, { shrinkImage });
    expect(r.images).toBeUndefined();
    expect(r.result).toContain('described by kimi-k3');
    expect(r.result).toContain('wide white witch hat');
    expect(asked[0][0][0].path).toBe('Lia – avatar');
  });
  it('one with only an emoji avatar says so; without picture: true it is the text alone', async () => {
    expect((await runCreatorTool('read_persona', { persona: 'Lia', picture: true }, { creator: creator(null), vision: true }, { shrinkImage })).result).toContain('has no picture');
    const plain = await runCreatorTool('read_persona', { persona: 'Lia' }, { creator: creator({ url: png, kind: 'card art' }), vision: true }, { shrinkImage });
    expect(plain.images).toBeUndefined();
  });
});

// decision 527: a cast member's pictures – the agent adds one the user sent (or a file), shown in the question
describe('cast pictures', () => {
  it('save_character reads the pictures to add before asking, and passes them on', async () => {
    const ctx = { ...mkCtx(), userImage: (n) => (n === 1 ? 'data:image/png;base64,AAAA' : null) };
    const r = await runCreatorTool('save_character', { card, look: { cast: [{ name: 'Ren', appearance: '1boy, grey hoodie', add_pictures: [{ image: 1 }], main_picture: 1 }] } }, ctx);
    expect(r.ok).toBe(true);
    expect(ctx.calls[0][1]).toContain('Cast pictures: Ren +1 (main: 1)');
    const look = ctx.calls.find((c) => c[0] === 'character')[3].look;
    expect(look.cast).toEqual([{ name: 'Ren', words: '1boy, grey hoodie' }]);
    expect(look.castPics).toEqual([{ name: 'Ren', add: ['data:image/png;base64,AAAA'], remove: [], main: 1 }]);
  });
  it('a picture the user did not send is said before anything is asked', async () => {
    const ctx = { ...mkCtx(), userImage: () => null };
    await expect(runCreatorTool('save_character', { card, look: { cast: [{ name: 'Ren', appearance: 'x', add_pictures: [{ image: 2 }] }] } }, ctx)).rejects.toThrow(/has not sent 2 images/);
    expect(ctx.calls).toHaveLength(0);
  });
});

// decision 528: an agent on the old schema sent the picture under six guessed names, all ignored without a word
describe('cast pictures under a guessed name', () => {
  it('a path in image / picture / avatar / portrait / imagePath / image_path adds it, once each; the result says so', async () => {
    const files = [];
    const ctx = { ...mkCtx(), userImage: () => null };
    const deps = { imageFile: async (p) => (files.push(p), `data:image/png;base64,${p}`) };
    const row = { name: 'Seren', appearance: '1girl, silver hair', image: 'cast/Seren.png', mood_board: 'x' };
    const r = await runCreatorTool('save_character', { card, look: { cast: [row, { name: 'Kaela', appearance: 'x', avatar: 'cast/Kaela.png', portrait: 'cast/Kaela2.png' }] } }, ctx, deps);
    expect(r.ok).toBe(true);
    expect(files).toEqual(['cast/Seren.png', 'cast/Kaela.png', 'cast/Kaela2.png']);
    const look = ctx.calls.find((c) => c[0] === 'character')[3].look;
    expect(look.castPics.map((o) => [o.name, o.add.length])).toEqual([['Seren', 1], ['Kaela', 2]]);
    expect(r.result).toContain('Cast pictures: Seren +1; Kaela +2');
    expect(r.result).toContain('Not used (no such cast field): mood_board');
  });
});
