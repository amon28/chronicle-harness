// Decision 746: which card is the same card, what of a character is yours, and which characters are there twice.
import { describe, it, expect } from 'vitest';
import { alike, alreadyHere, cardPrint, copies, differs, editsOf, importNote, justCame, keepsLore, mergeLore } from '../../src/samecard.js';
import { applyReimport, undoReimport } from '../../src/reimport.js';

const long = (who) => `${who} keeps the lighthouse on the north cape and writes down every ship that passes. She counts the gulls in the morning, mends nets at noon, and lights the lamp before dusk whatever the weather does.`;
const card = (o = {}) => ({ name: 'Avery', description: long('Avery'), personality: 'quiet, exact', scenario: 'A storm is coming.', first_mes: 'The door opens. "You are late," she says.', mes_example: '', system_prompt: '', post_history_instructions: '', alternate_greetings: ['Hello there.'], tags: ['sea'], ...o });
const book = (id, entries = [{ id: `${id}_0`, keys: ['lamp'], content: 'It burns oil.' }, { id: `${id}_1`, keys: ['cape'], content: 'North.' }]) => ({ id, name: 'Lore', entries: structuredClone(entries) });
const made = (id, c = card(), o = {}, b = null) => ({ id, name: c.name, cardMode: true, card: structuredClone(c), imported: importNote(c, c, b, { at: 1000 }), ...o });
const old = (id, c = card(), o = {}) => ({ id, name: c.name, cardMode: true, card: structuredClone(c), ...o });

describe('the same card', () => {
  it('by its words: not by line ends, spaces, accents stored another way, tags or notes', () => {
    expect(cardPrint(card({ description: 'a\r\n\r\nb  cafe\u0301 ', tags: [], creator_notes: 'x' }))).toBe(cardPrint(card({ description: 'a\nb caf\u00e9' })));
    for (const o of [{ name: 'Bo' }, { description: 'x' }, { first_mes: 'x' }, { scenario: '' }, { description: 'quiet, exact', personality: long('Avery') }]) expect(cardPrint(card(o))).not.toBe(cardPrint(card()));
  });
  it('one tap, by the tap and not by the clock: a file a minute late is still its own, a new tap after the first card came is a new wish', () => {
    const p = made('p1'); // it came at 1000
    expect(justCame([p], card(), { at: 61000, tap: 500 })).toBe(p); // the second file of the tap, a minute late
    expect(justCame([p], card(), { at: 400000, tap: 500 })).toBe(p);
    expect(justCame([p], card(), { at: 4000, tap: 3000 })).toBe(p); // a double tap
    expect(justCame([p], card(), { at: 21500, tap: 21000 })).toBeUndefined(); // on purpose
    expect(justCame([p], card(), { at: 21500, tap: 21000, storedAt: new Map([['p1', 19000]]) })).toBe(p); // tapped again while the first was still coming in
    expect(justCame([made('p1', card(), { imported: { ...p.imported, at: 9e12 } })], card(), { at: 21500, tap: 21000 })).toBeUndefined(); // the clock was put back since
  });
  it('no tap known: only files that come close together; another card of the same name comes in', () => {
    const p = made('p1');
    expect(justCame([p], card(), { at: 12000 })).toBe(p);
    expect(justCame([p], card(), { at: 1000, tap: 0 })).toBe(p);
    expect(justCame([p], card(), { at: 21000 })).toBeUndefined();
    expect(justCame([p], card(), { at: 60000, since: 2000 })).toBeUndefined(); // picked again by hand
    expect(justCame([p], card({ description: 'A smith from the south who never saw the sea and does not want to.' }), { at: 1500 })).toBeUndefined();
    expect(justCame([old('p2')], card(), { at: 1500 })).toBeUndefined();
    // two files of one page that differ a little
    const c = { ...card(), chub_path: 'ana/avery-1' };
    expect(justCame([made('p1', c)], { ...c, first_mes: 'Another one.' }, { at: 1500 })?.id).toBe('p1');
    expect(justCame([made('p1', c)], { ...c, chub_path: 'ana/avery-2', first_mes: 'Another one.' }, { at: 1500 })).toBeUndefined();
  });
  it('already here: also when you edited, renamed or cut it, with and without a note of the import', () => {
    const cut = card({ description: long('Avery').slice(0, 110), first_mes: 'Mine.' });
    expect(alreadyHere([made('x', card({ name: 'Bo' })), made('p1')], card())).toMatchObject({ p: { id: 'p1' }, same: true });
    expect(alreadyHere([{ ...made('p1'), name: 'My keeper', card: { ...cut, name: 'My keeper' } }], card())).toMatchObject({ p: { id: 'p1' }, same: true });
    expect(alreadyHere([old('p1', cut)], card())).toMatchObject({ p: { id: 'p1' }, same: false });
    expect(alreadyHere([old('p1', { ...card(), description: card().description + ' ' + long('Bo and Cleo') + ' Mine, all mine.' })], card())?.p.id).toBe('p1');
  });
  it('a name alone is not enough, and two pages are two cards', () => {
    expect(alreadyHere([old('p1', card({ description: 'A smith from the south who never saw the sea, and never will if it is up to him and his dog.', personality: 'loud', scenario: 'The forge.', first_mes: 'Clang.' }))], card())).toBeNull();
    expect(alreadyHere([old('p1', card({ chub_path: 'ana/avery-1' }))], card({ chub_path: 'ben/avery-9', first_mes: 'Another story starts here, in a town far away from any sea.' }))).toBeNull();
    expect(alreadyHere([{ ...old('p1'), cardMode: false }], card())).toBeNull();
    expect(alreadyHere([], card())).toBeNull();
  });
  it('from the same page: the new version of it', () => {
    const p = { ...old('p1', card({ name: 'Avery the Old', description: 'All of it was written anew by its maker.' })), sourceUrl: 'https://chub.ai/characters/Ana/avery-1' };
    expect(alreadyHere([p], card(), 'https://www.chub.ai/characters/ana/avery-1?x=1')).toMatchObject({ p: { id: 'p1' }, same: false });
    // what a card says of itself is not enough: a copied card can still name the one it was made from
    expect(alreadyHere([old('p1', card({ chub_path: 'ana/avery-1' }))], card({ name: 'Bo', chub_path: 'ana/avery-1', description: 'Someone else.' }))).toBeNull();
  });
  it('very short cards are compared whole', () => {
    const tiny = (d) => ({ name: 'A', description: d });
    expect(alike(tiny('one two three'), tiny('one two three'))).toBe(1);
    expect(alike(tiny('one two three'), tiny('one two four'))).toBe(0);
  });
});

describe('what is yours', () => {
  it('the changed fields and lorebook entries, by name; not known for one from before', () => {
    const b = book('lb_p_1');
    const p = made('p1', card(), {}, b);
    expect(editsOf(p, b)).toEqual([]);
    p.card = { ...p.card, first_mes: 'Mine', alternate_greetings: [] };
    p.name = 'Ave';
    b.entries[0].content = 'It burns gas.';
    b.entries.push({ id: 'le_12345678', keys: ['x'], content: 'mine' });
    expect(editsOf(p, b)).toEqual(['name', 'first message', 'other greetings', '1 lorebook entry', '1 lorebook entry of your own']);
    expect(differs(p, card({ description: 'New' }))).toEqual([{ name: 'name', yours: true }, { name: 'description', yours: false }, { name: 'first message', yours: true }, { name: 'other greetings', yours: true }]);
    expect(editsOf(old('p2'), null)).toBeNull();
    expect(editsOf(old('p2', card(), { history: [{}] }), null)).toEqual(['its text']);
  });
  it('an update takes the card\u2019s entries anew, keeps yours, doubles none, and can be undone', async () => {
    const b = book('lb_p_1');
    const p = made('p1', card(), { lorebookId: b.id, voice: 'v' }, b);
    b.entries.push({ id: 'le_a', keys: ['x'], content: 'mine' }, { id: 'le_b', keys: ['cape'], content: 'North.' });
    const deps = { lorebookById: (id) => (id === b.id ? b : null), newLorebook: () => null, cardPrompt: () => 'P', picture: null, putArt: async () => {} };
    const was = structuredClone(p.imported);
    const r = await applyReimport(p, card({ description: 'New' }), book('lb_p_1'), { ...deps, item: 'f-1' });
    expect(p.imported.item).toBe('f-1'); // in the same save as the text: closed in between, it is not asked about again
    expect(r.changes).toEqual(['description']);
    expect(b.entries.map((e) => e.id)).toEqual(['lb_p_1_0', 'lb_p_1_1', 'le_a']);
    expect(editsOf(p, b)).toEqual(['1 lorebook entry of your own']);
    expect(p.voice).toBe('v');
    expect(undoReimport(p, deps.lorebookById)).toBe(true);
    expect(p.imported).toEqual(was);
    expect(b.entries).toHaveLength(4);
  });
  it('so is one another character uses, or that came with another one\u2019s card', async () => {
    const b = book('lb_p_1');
    const [p, q] = [made('p_1', card(), { lorebookId: b.id }, b), made('p_2', card({ name: 'Bo' }), { lorebookId: b.id }, b)];
    const deps = { lorebookById: () => b, newLorebook: () => null, cardPrompt: () => '', putArt: async () => {} };
    for (const x of [p, q]) await applyReimport(x, card({ description: 'New' }), { ...book('lb_p_1'), entries: [] }, { ...deps, personas: [p, q] });
    expect(b.entries).toHaveLength(2);
    expect(keepsLore(q, [{ id: 'p_1' }, q])).toBe(true); // Avery has another one now, this is still hers
    expect(keepsLore(p, [p])).toBe(false);
  });
  it('the line you wrote stays; the one the app made of the card is made anew; no lorebook before is none after Undo', async () => {
    const deps = { lorebookById: () => null, newLorebook: (b) => b, cardPrompt: () => '', putArt: async () => {} };
    const fresh = card({ creator_notes: 'New notes' });
    const line = async (o) => (((p) => applyReimport(p, fresh, book('lb_p_1'), deps).then(() => p))(made('p_1', card({ creator_notes: '<b>Old</b> notes' }), o)));
    expect((await line({ description: 'My keeper <3' })).description).toBe('My keeper <3');
    for (const description of ['<b>Old</b> notes', 'Old notes', '<div style="x', '']) expect((await line({ description })).description).toBe('New notes');
    const p = await line({ description: '' });
    expect(p.lorebookId).toBe('lb_p_1');
    undoReimport(p, deps.lorebookById);
    expect('lorebookId' in p).toBe(false);
  });
  it('tags, notes, the depth of a note and an entry\u2019s place are named when you changed them', () => {
    const b = book('lb_p_1');
    const p = made('p1', card({ depth_prompt: { prompt: 'Rain.', depth: 4, role: 'system' } }), { lorebookId: b.id }, b);
    expect(editsOf(p, b)).toEqual([]);
    p.card = { ...p.card, tags: ['mine'], creator_notes: 'Mine', depth_prompt: { ...p.card.depth_prompt, depth: 1 } };
    b.entries[0].constant = true;
    expect(editsOf(p, b)).toEqual(["character's note", 'tags', 'creator notes', '1 lorebook entry']);
    b.entries[0].constant = false; // as if it had never been touched
    expect(editsOf(p, b)).not.toContain('1 lorebook entry');
  });
  it('a lorebook you attached yourself is left alone', async () => {
    const own = { id: 'lb_0a1b2c3d', entries: [{ id: 'lb_0a1b2c3d_0', keys: ['x'], content: 'mine' }] };
    const p = made('p1', card(), { lorebookId: own.id });
    await applyReimport(p, card({ description: 'New' }), book('lb_p1'), { lorebookById: () => own, newLorebook: () => null, cardPrompt: () => '', putArt: async () => {} });
    expect(own.entries).toHaveLength(1);
    expect(['lb_p_12345678', 'lb1', undefined].map((lorebookId) => keepsLore({ id: 'p_12345678', lorebookId }))).toEqual([false, false, false]);
    expect(mergeLore(null, own.entries)).toEqual(own.entries);
  });
});

describe('characters that are there twice', () => {
  const none = () => null;
  it('the same name and text, from before and since; each once', () => {
    expect(copies([old('a'), old('b'), old('c', card({ name: 'Bo' }))], none).map((g) => g.map((x) => [x.p.id, x.edits]))).toEqual([[['a', []], ['b', []]]]);
    expect(copies([old('a'), made('b')], none)[0].map((x) => x.p.id)).toEqual(['a', 'b']);
    expect(copies([old('a'), made('b', card(), { cardMode: false })], none)).toEqual([]);
  });
  it('an edited one is never called an exact copy', () => {
    const e = made('b');
    e.card = { ...e.card, first_mes: 'Mine' };
    expect(copies([made('a'), e], none)[0].map((x) => x.edits)).toEqual([[], ['first message']]);
    expect(copies([old('a'), old('b', card({ first_mes: 'Mine' }))], none)).toEqual([]); // nobody knows which is the first: two characters
    expect(copies([old('a'), old('b', card(), { voice: { id: 1 }, look: { words: 'x' } })], none)[0][1].edits).toEqual(['voice', 'look']);
  });
  it('one renamed, one you made with Copy, or one you chose to keep is not offered', () => {
    expect(copies([old('a'), old('b', card(), { name: 'Avery (copy)' })], none)).toEqual([]);
    const both = made('b');
    both.imported.both = true;
    expect(copies([made('a'), both], none)).toEqual([]);
  });
  it('another picture, your line, and settings nobody thought of are said; other tags are not', () => {
    const pic = (o) => ({ avatar: { image: 'data:' + o } });
    expect(copies([old('a', card(), pic(1)), old('b', card({ tags: ['x'], creator_notes: 'n' }), pic(2))], none)[0].map((x) => [x.edits, x.pic])).toEqual([[[], true], [[], true]]);
    expect(copies([old('a'), old('b', card(), { description: 'My keeper' }), old('c', card(), { somethingNew: 1 })], none)[0].map((x) => x.edits)).toEqual([[], ['line about it'], ['other settings']]);
  });
  it('another lorebook is said', () => {
    const books = { x: book('x'), y: book('y', [{ id: 'y_0', keys: [], content: 'z' }]), z: book('z') };
    const g = copies([old('a', card(), { lorebookId: 'x' }), old('b', card(), { lorebookId: 'z' }), old('c')], (id) => books[id]);
    expect(g[0].map((x) => x.edits)).toEqual([['a different lorebook'], ['a different lorebook'], []]);
    expect(copies([old('a', card(), { lorebookId: 'x' }), old('b', card(), { lorebookId: 'z' })], (id) => books[id])[0].map((x) => x.edits)).toEqual([[], []]);
  });
  it('300 characters with long texts are looked at quickly', () => {
    const list = Array.from({ length: 300 }, (_, i) => old('p' + i, card({ name: 'C' + (i % 290), description: long('X' + i).repeat(60) })));
    const at = performance.now();
    copies(list, none);
    alreadyHere(list, card({ name: 'C3' }));
    expect(performance.now() - at).toBeLessThan(1500);
  });
});
