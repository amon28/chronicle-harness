import { describe, it, expect } from 'vitest';
import { importLorebook, worldInfoJson, activeLore } from '../../src/lore.js';
import { personaToCard } from '../../src/cards.js';
import { picTags, withPicSlots, picStreamText } from '../../src/rppics.js';
import { fixMarks } from '../../src/rpmarks.js';
import { guessMood } from '../../src/rpmoods.js';
import { planPresetChange } from '../../src/rppresets.js';

// decision 506: the roleplay findings of the Sonnet audit
describe('lorebook import keeps an entry at a depth', () => {
  it('from a SillyTavern card (position after_char + extensions.position 4) and from Chronicle’s own export', () => {
    const st = importLorebook({ entries: [{ keys: ['sea'], content: 'Salty.', position: 'after_char', extensions: { position: 4, depth: 2, role: 1 } }] }, 'x', 'b');
    expect(st.entries[0]).toMatchObject({ position: 'depth', depth: 2, role: 'user' });
    const book = { name: 'W', entries: [{ id: 'e', keys: ['sea'], content: 'Salty.', position: 'depth', depth: 3, role: 'assistant' }, { id: 'f', keys: ['sky'], content: 'Blue.', position: 'after' }] };
    const card = personaToCard({ name: 'Lia', prompt: 'p' }, book);
    const back = importLorebook(card.data, 'x', 'b');
    expect(back.entries.map((e) => [e.position, e.depth, e.role])).toEqual([['depth', 3, 'assistant'], ['after', 4, 'system']]);
  });
  it('reads SillyTavern’s recursion switches and uses them', () => {
    const b = importLorebook({ entries: { 0: { key: ['sea'], content: 'The sea has a ship.', preventRecursion: true }, 1: { key: ['ship'], content: 'Ship.' }, 2: { key: ['sea'], content: 'Sea two mentions a whale.' }, 3: { key: ['whale'], content: 'Whale.', excludeRecursion: true } } }, 'x', 'b');
    expect(b.entries[0].recurse).toBe(false);
    expect(b.entries[3].excludeRecursion).toBe(true);
    const r = activeLore([{ ...b, recursive: true }], 'the sea');
    const got = r.hits.map((h) => h.entry.content);
    expect(got).toContain('The sea has a ship.');
    expect(got).not.toContain('Ship.'); // its text starts nothing
    expect(got).not.toContain('Whale.'); // only the messages can start it
  });
});

describe('a lorebook on its own as SillyTavern World Info', () => {
  it('round-trips through import with every setting', () => {
    const book = { name: 'World', entries: [{ id: 'a', name: 'Sea', keys: ['sea', 'ocean'], secondaryKeys: ['ship'], selective: true, logic: 'not_any', content: 'Salty.', position: 'depth', depth: 6, role: 'user', order: 50, probability: 40, caseSensitive: true, wholeWords: false, sticky: 2, cooldown: 3, delay: 1, recurse: false, excludeRecursion: true, enabled: false, constant: true }] };
    const wi = worldInfoJson(book);
    expect(wi.entries['0'].key).toEqual(['sea', 'ocean']);
    const back = importLorebook(JSON.parse(JSON.stringify(wi)), 'x', 'b').entries[0];
    expect(back).toMatchObject({ name: 'Sea', keys: ['sea', 'ocean'], secondaryKeys: ['ship'], selective: true, logic: 'not_any', content: 'Salty.', position: 'depth', depth: 6, role: 'user', order: 50, probability: 40, caseSensitive: true, wholeWords: false, sticky: 2, cooldown: 3, delay: 1, recurse: false, excludeRecursion: true, enabled: false, constant: true });
  });
});

describe('card export', () => {
  it('keeps an imported card’s own creator notes, nickname and group-only greetings', () => {
    const notes = 'A long note. '.repeat(30);
    const p = { name: 'Lia', description: notes.slice(0, 80), card: { description: 'd', creator_notes: notes, nickname: 'Li', group_only_greetings: ['Hi all'] } };
    const d = personaToCard(p).data;
    expect(d.creator_notes).toBe(notes);
    expect(d.nickname).toBe('Li');
    expect(d.group_only_greetings).toEqual(['Hi all']);
    expect(personaToCard({ name: 'Bo', description: 'My helper', prompt: 'x' }).data.creator_notes).toBe('My helper');
  });
});

describe('picture tags with brackets in the prompt', () => {
  const text = 'She waves.\n\n![a smile](imagine: a girl (smiling softly) in a field, (masterpiece:1.2))\n\nThen leaves.';
  it('take the whole prompt and leave nothing of it in the reply', () => {
    expect(picTags(text)[0].prompt).toBe('a girl (smiling softly) in a field, (masterpiece:1.2)');
    const s = withPicSlots(text, 'n');
    expect(s.text).not.toContain('masterpiece');
    expect(s.text).toContain('Then leaves.');
    expect(picStreamText(text)).toBe('She waves.\n\n*🖼 a smile*\n\nThen leaves.');
  });
  it('a tag still being written is not one yet; two tags on a line are two', () => {
    expect(picTags('![x](imagine: a cat (sleeping')).toEqual([]);
    expect(picTags('![a](imagine: one) and ![b](imagine: two (2))').map((t) => t.prompt)).toEqual(['one', 'two (2)']);
  });
});

describe('fix marks and inch marks', () => {
  it('adds no quote for 5\'6" or a 6" blade', () => {
    expect(fixMarks('*She is 5\'6" tall and smiles.*')).toBe('*She is 5\'6" tall and smiles.*');
    expect(fixMarks('*He draws a 6" blade.* "Back off.')).toBe('*He draws a 6" blade.* "Back off."');
  });
});

describe('mood guesses', () => {
  it('do not read "human" as happy or a handshake / head shake as scared', () => {
    expect(guessMood('*The old woman looks at the human soldier and shrugs.* "Not my problem."')).toBe('neutral');
    expect(guessMood("*He shakes the stranger's hand and nods.*")).toBe('neutral');
    expect(guessMood('*She shakes her head.*')).toBe('neutral');
  });
  it('still read humming and shaking', () => {
    expect(guessMood('*She hums a tune and smiles.*')).toBe('happy');
    expect(guessMood('*Her hands shake as she backs away, trembling.*')).toBe('scared');
  });
});

describe('a preset’s samplers changed by the assistant', () => {
  it('change only the ones named; the imported stop list stays; null clears one', () => {
    const s = { rpPresets: [{ id: 'p1', name: 'Imported', samplers: { temperature: 1, top_p: 0.9, stop: ['\nUser:'] } }] };
    const r = planPresetChange(s, 'edit', { preset: 'p1', set: { samplers: { temperature: 0.7, top_p: null } } });
    expect(r.list[0].samplers).toEqual({ temperature: 0.7, stop: ['\nUser:'] });
  });
});
