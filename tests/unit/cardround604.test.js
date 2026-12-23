// Decision 604: what a character's file says must be what the character is now.
import { describe, it, expect } from 'vitest';
import { cardLorebook, personaToCard, readCard } from '../../src/cards.js';
import { discardEdits, importLorebook, newEntry, worldInfoJson } from '../../src/lore.js';
import { castPicsToDrop } from '../../src/rppics.js';

const read = async (json) => (await readCard(new File([JSON.stringify(json)], 'c.json'))).card;
const withNote = { spec: 'chara_card_v2', data: { name: 'Alex', description: 'd', extensions: { depth_prompt: { prompt: 'OLD NOTE', depth: 4, role: 'system' }, talkativeness: 0.5 } } };

describe('a character exported again', () => {
  it('without the note you emptied; with it when it is there; other extensions stay', async () => {
    const card = await read(withNote);
    expect(personaToCard({ name: 'Alex', card: { ...card, depth_prompt: null } }).data.extensions).toEqual({ talkativeness: 0.5 });
    expect(personaToCard({ name: 'Alex', card: { ...card, depth_prompt: { prompt: 'New', depth: 2, role: 'user' } } }).data.extensions.depth_prompt).toEqual({ prompt: 'New', depth: 2, role: 'user' });
    // a card kept from before the app read the note
    const { depth_prompt: _d, ...older } = card;
    expect(personaToCard({ name: 'Alex', card: older }).data.extensions.depth_prompt.prompt).toBe('OLD NOTE');
  });
  it('its lorebook’s own settings survive the card and the World Info file', async () => {
    const book = { id: 'lb', name: 'Glade', scanDepth: 7, budgetTokens: 900, recursive: false, byMeaning: true, entries: [{ ...newEntry(), keys: ['glade'], content: 'A clearing.' }] };
    const want = { scanDepth: 7, budgetTokens: 900, recursive: false, byMeaning: true };
    const json = JSON.parse(JSON.stringify(personaToCard({ name: 'Alex', card: await read(withNote) }, book)));
    expect(cardLorebook(await read(json), 'x')).toMatchObject(want);
    expect(importLorebook(JSON.parse(JSON.stringify(worldInfoJson(book))), 'Glade', 'x')).toMatchObject(want);
  });
});

describe('a duplicated character’s cast pictures', () => {
  const look = (...pics) => ({ cast: [{ name: 'Rose', pics }] });
  it('are deleted only when no other character has them', () => {
    expect(castPicsToDrop(look('cp_aaaaaa', 'cp_bbbbbb'), null, [{ id: 'other', look: look('cp_aaaaaa') }, { id: 'none' }])).toEqual(['cp_bbbbbb']);
    expect(castPicsToDrop(look('cp_aaaaaa', 'cp_bbbbbb'), look('cp_bbbbbb'), [])).toEqual(['cp_aaaaaa']);
  });
});

describe('“Discard” in the lorebook editor, whose fields write as you type', () => {
  it('puts back what you changed, added and deleted, not what the living lorebook wrote meanwhile', () => {
    const e = (id, content) => ({ id, content, keys: [id] });
    const book = { id: 'lb', name: 'Glade', scanDepth: 4, entries: [e('a', 'A'), e('b', 'B'), e('c', 'C')] };
    const was = structuredClone(book);
    const kept = book;
    book.scanDepth = 9;
    book.byMeaning = true;
    book.entries[0].content = 'typed over';
    book.entries[2].content = 'written by a reply';
    book.entries.splice(1, 1); // deleted here
    book.entries.push(e('mine', ''), e('living', 'new from a reply'));
    discardEdits(book, was, new Set(['a', 'b', 'mine']));
    expect(book).toBe(kept);
    expect(book).toEqual({ id: 'lb', name: 'Glade', scanDepth: 4, entries: [e('a', 'A'), e('b', 'B'), e('c', 'written by a reply'), e('living', 'new from a reply')] });
  });
});
