import { describe, expect, it } from 'vitest';
import { cleanOutfits, clothesSaid, dressed, findOutfit, lookParts, peopleFinder, readBraces, saysClothes, splitLook, wearOf, withoutBraces } from '../../src/outfits.js';
import { applyCastChanges, cleanLook, picKey, picRequest, picTags } from '../../src/rppics.js';
import { cleanWear, clothesAt, inScene, setWear, wearLines, wearUpTo, wornNow } from '../../src/worn.js';
import { moodPrompt } from '../../src/rpmoods.js';
import { personaToCard } from '../../src/cards.js';
import { makeCharx, openCharx } from '../../src/charx.js';
import { runCreatorTool } from '../../src/creatortools.js';
import { buildChatExport, parseChatExport, planChatImport } from '../../src/chatexport.js';

const UNIFORM = { name: 'School uniform', words: 'white blouse, navy pleated skirt', when: 'at school' };
const SWIM = { name: 'Swimsuit', words: 'red one-piece swimsuit', when: 'at the beach' };
const mari = { id: 'p1', name: 'Mari', look: cleanLook({ words: '1girl, black hair', outfits: [UNIFORM, SWIM] }) };
const ren = { id: 'p2', name: 'Ren', look: cleanLook({ words: '1boy, blond', outfits: [{ name: 'Suit', words: 'grey suit' }, { name: 'Pajamas', words: 'striped pajamas' }] }) };
const me = { id: 'u1', me: true, name: 'Alex', look: cleanLook({ words: 'tall', outfits: [{ name: 'Travel', words: 'green cloak' }] }) };
const ask = (prompt, people = [mari, ren, me], worn = null, caption = '') => picRequest({ prompt, caption, key: picKey(prompt) }, people, [], worn).prompt;
const pic = (p, cap = 'x') => `Text.\n\n![${cap}](imagine: ${p})`;
const say = (at, content, more = {}) => ({ role: 'assistant', at, content, personaId: 'p1', ...more });

describe('outfits, checked (753)', () => {
  it('keeps name, words and when; nothing typed is lost to a missing or double name', () => {
    expect(cleanOutfits([{ name: ' A  b ', words: 'x\ny', when: '' }, { name: 'a B', words: 'z' }, { words: 'coat' }, { name: '' }, null, 4])).toEqual([{ name: 'A b', words: 'x y' }, { name: 'a B 2', words: 'z' }, { name: 'Outfit 3', words: 'coat' }]);
  });
  it('has limits, and braces cannot get in', () => {
    const o = cleanOutfits(Array.from({ length: 30 }, () => ({ name: 'n{'.repeat(60), words: '}w'.repeat(900), when: 'q'.repeat(500) })));
    expect(o).toHaveLength(12);
    expect(new Set(o.map((x) => x.name.toLowerCase())).size).toBe(12);
    for (const x of o) expect([x.name.length <= 40, x.words.length <= 300, x.when.length <= 80, /[{}]/.test(x.name + x.words)]).toEqual([true, true, true, false]);
    expect(cleanOutfits('x')).toEqual([]);
    expect(cleanOutfits([{ name: 'x', words: 'a'.repeat(299) + '😀' }])[0].words).not.toMatch(/[\ud800-\udbff]$/);
  });
  it('a look and a cast row keep them, and a look without any is as before', () => {
    expect(cleanLook({ words: 'a', cast: [{ name: 'Bo', outfits: [SWIM] }] }).cast[0].outfits).toEqual([SWIM]);
    expect(cleanLook({ words: 'a', outfits: [] })).toEqual({ words: 'a' });
    const c = applyCastChanges([{ name: 'Bo', words: 'w', outfits: [SWIM] }], [{ name: 'bo', set: { words: 'v' } }]).cast[0];
    expect(c.outfits).toEqual([SWIM]);
    expect(applyCastChanges([c], [{ name: 'Bo', set: { outfits: [] } }]).cast[0].outfits).toBeUndefined();
  });
  it('test pictures and portraits wear the default', () => {
    expect(dressed(mari.look)).toBe('1girl, black hair, white blouse, navy pleated skirt');
    expect(moodPrompt(mari.look, 'happy').prompt).toContain('1girl, black hair, white blouse');
    expect(dressed({ words: 'a' })).toBe('a');
  });
});

describe('which outfit is meant', () => {
  const o = mari.look.outfits;
  it('forgives case, spaces, "her … outfit", a plural and one wrong letter', () => {
    for (const t of ['school uniform', 'SCHOOL  UNIFORM', 'schooluniform', 'school_uniform', '"School uniform"', 'her school uniform', 'in the school uniform', 'School uniforms', 'schol uniform']) expect(findOutfit(o, t)?.outfit.name, t).toBe('School uniform');
    expect(findOutfit(o, 'default').outfit.name).toBe('School uniform');
  });
  it('does not take other clothes for one', () => {
    const list = cleanOutfits([{ name: 'Red shirt', words: 'a' }, { name: 'Outfit 1', words: 'b' }]);
    for (const t of ['red skirt', 'rad shirt', 'outfit 2', 'shirt', 'a shirt with a red shirt', '']) expect(findOutfit(list, t), t).toBeNull();
  });
  it('a name with more behind it is the outfit and that', () => {
    expect(wearOf(o, 'swimsuit, barefoot')).toMatchObject({ name: 'Swimsuit', words: 'red one-piece swimsuit, barefoot' });
    expect(wearOf(o, 'swimsuit (wet)')).toMatchObject({ name: 'Swimsuit', extra: 'wet' });
    expect(wearOf(o, 'torn white shirt, barefoot')).toEqual({ words: 'torn white shirt, barefoot', say: 'torn white shirt, barefoot' });
  });
});

describe('the request to the image model', () => {
  it('old looks: the same, letter for letter', () => {
    const old = [{ name: 'Mari', look: { words: '1girl, black hair, school uniform', style: 'ink', cast: [{ name: 'Bo', words: 'short' }] } }, { name: 'Alex', look: { words: 'tall' } }];
    expect(picRequest({ prompt: 'Mari and Alex, , in red dresses,  dusk', caption: '' }, old).prompt).toBe('ink, 1girl, black hair, school uniform, tall, Mari and Alex, , in red dresses,  dusk');
    expect(picRequest({ prompt: 'a {weird} thing', caption: '' }, old).prompt).toBe('ink, a {weird} thing');
    expect(picRequest({ prompt: 'x'.repeat(1000), caption: 'Mari' }, old).prompt).toHaveLength(1000);
  });
  it('no braces: what they wear now, else the default – each their own, body then clothes', () => {
    expect(ask('Mari and Ren on the roof')).toBe('1girl, black hair, white blouse, navy pleated skirt, 1boy, blond, grey suit, Mari and Ren on the roof');
    expect(ask('Mari on the roof', [mari], new Map([['p1', { words: 'a robe' }]]))).toBe('1girl, black hair, a robe, Mari on the roof');
  });
  it('braces: an outfit by name, or those very clothes; neither they nor the name get through', () => {
    const p = ask('Mari {swimsuit}, Ren {torn white shirt, barefoot}, on the roof at dusk');
    expect(p).toBe('1girl, black hair, red one-piece swimsuit, 1boy, blond, torn white shirt, barefoot, Mari, Ren, on the roof at dusk');
  });
  it('clothes without braces leave the saved ones out, only for whoever they are about', () => {
    expect(ask('Mari in a red dress, dancing', [mari])).toBe('1girl, black hair, Mari in a red dress, dancing');
    const p = ask('Mari in a red dress beside Ren, dusk');
    expect(p).not.toContain('white blouse');
    expect(p).toContain('grey suit');
    expect(ask('Mari and Ren in swimsuits')).not.toMatch(/blouse|grey suit/);
    expect(ask('Mari and Ren, both wearing yukatas')).not.toMatch(/blouse|grey suit/);
    for (const t of ['Mari wearing a smile', 'Mari at her address by the wardrobe', 'Mari with a hat', 'Mari under a coat of snow', 'Mari pants heavily']) expect(ask(t), t).toContain('white blouse');
  });
  it('the scene is never cut because of clothes', () => {
    const scene = `Mari {${'silk robe, '.repeat(25)}} ${'by the sea, '.repeat(70)}THE END`;
    expect(ask(scene, [mari])).toMatch(/THE END$/);
  });
  it('a caption names somebody too, and its braces do not get through', () => {
    expect(ask('on a bench {swimsuit}', [mari], null, 'Mari rests')).not.toMatch(/[{}]/);
  });
  it('macros, a nickname, a name in another name, an alias, one without a look', () => {
    expect(ask('{{char}} {swimsuit} with {{user}}')).toContain('red one-piece swimsuit, tall, green cloak, Mari with Alex');
    const kato = { id: 'p3', name: 'Mari Kato', look: cleanLook({ words: 'grey hair', outfits: [{ name: 'Lab', words: 'lab coat' }] }) };
    expect(ask('Mari Kato {lab} at a desk', [mari, kato])).toBe('grey hair, lab coat, Mari Kato at a desk');
    const nick = [{ ...mari, name: 'Mimi' }, mari];
    expect(ask('Mimi and Mari {swimsuit} by a pool', nick)).toBe('1girl, black hair, red one-piece swimsuit, Mimi and Mari by a pool');
    expect(ask('Mari {swimsuit}, Bob {red shirt} waving', [mari])).toBe('1girl, black hair, red one-piece swimsuit, Mari, Bob, red shirt waving');
  });
  it('the cast: by name and alias, and two cards with the same name in theirs', () => {
    const card = (id, name, words) => ({ id, name, look: cleanLook({ words: 'narrator', cast: [{ name: 'Midori', aliases: ['the florist'], words: 'green hair', outfits: [{ name: 'Work', words }] }] }) });
    expect(ask('the florist {work} in a shop', [card('a', 'Town', 'apron dress')])).toBe('green hair, apron dress, the florist in a shop');
    const two = ask('Midori {work} smiles', [card('a', 'Town', 'apron dress'), card('b', 'City', 'black suit')]);
    expect(two).toContain('apron dress');
    expect(two).toContain('black suit');
  });
  it('a scene has nobody in it', () => {
    expect(picRequest({ prompt: 'a school', scene: true }, [mari]).prompt).toBe('a school, scenery, no humans');
  });
  it('hostile text ends quickly and leaves no brace', () => {
    for (const t of ['{'.repeat(1000), '}{'.repeat(500), 'Mari {'.repeat(160), 'Mari {a}'.repeat(120), `Mari ${' '.repeat(900)}{x}`, 'wearing '.repeat(120), 'dress '.repeat(160), 'Mari A'.repeat(160) + '{x}']) {
      const t0 = performance.now();
      const p = ask(t);
      expect(performance.now() - t0, t.slice(0, 20)).toBeLessThan(300);
      expect(p).not.toMatch(/[{}]/);
    }
  });
});

describe('read apart', () => {
  it('whose braces they are', () => {
    const find = peopleFinder([{ name: 'Mari' }, { name: 'Ren' }]);
    const who = (t) => readBraces(t, find).braces.map((b) => b.who);
    expect(who('Mari {a}, Ren {b}')).toEqual([[0], [1]]);
    expect(who('Mari, {a}')).toEqual([[0]]);
    expect(who('Mari smiling softly {a} and Ren')).toEqual([[0]]);
    expect(who('Mari and Bob {a}')).toEqual([[]]);
    expect(who('Mari {Ren’s coat}')).toEqual([[0]]);
    expect(readBraces('Mari {same}', find).braces[0].text).toBe('');
  });
  it('words for people have no braces', () => {
    expect(withoutBraces('Mari {swimsuit}, by the sea')).toBe('Mari, swimsuit, by the sea');
    expect(withoutBraces('plain,  text')).toBe('plain,  text');
  });
  it('clothes words', () => {
    for (const t of ['red dress', 'school uniforms', 'in a tank top', 'naked', 'wearing red', '制服姿']) expect(saysClothes(t), t).toBe(true);
    for (const t of ['on top of a hill', 'the suite', 'rust-coated gate', 'wearing glasses', 'shortly', 'a tower']) expect(saysClothes(t), t).toBe(false);
    const find = peopleFinder([{ name: 'Mari' }, { name: 'Ren' }]);
    const t = 'Mari, dusk, Ren in jeans';
    expect([...clothesSaid(t, find(t))]).toEqual([[1, 'jeans']]);
  });
});

describe('what each one wears now', () => {
  const chat = (messages, more = {}) => ({ messages, ...more });
  const now = (c, at) => wornNow(c, [mari, ren, me], at).get('p1');
  it('the default, then the newest braces, for each on their own', () => {
    expect(now(chat([]))).toMatchObject({ by: 'default', name: 'School uniform' });
    const c = chat([say(1, pic('Mari {swimsuit} and Ren {pajamas}')), say(2, pic('Mari {a red coat}')), say(3, pic('Mari waves')), { role: 'user', at: 4, content: pic('Mari {school uniform}') }]);
    expect(now(c)).toMatchObject({ by: 'story', words: 'a red coat' });
    expect(wornNow(c, [mari, ren]).get('p2')).toMatchObject({ name: 'Pajamas' });
  });
  it('a swipe, an edit and a deleted reply do not upset it; an old picture gets what was worn then', () => {
    const a = say(1, pic('Mari {swimsuit}'));
    const b = say(3, pic('Mari {school uniform}'), { alts: [{ content: pic('Mari {bathrobe}') }] });
    const c = chat([a, { role: 'user', at: 2, content: 'hi' }, b]);
    expect(now(c).name).toBe('School uniform');
    b.content = pic('Mari sleeps');
    expect(now(c).name).toBe('Swimsuit');
    c.messages.push(say(5, pic('Mari {kimono}')));
    expect(now(c, { msg: b, key: picTags(b.content)[0].key }).name).toBe('Swimsuit');
    expect(now(c).words).toBe('kimono');
    c.messages.pop();
    a.content = 'no picture';
    expect(now(c).by).toBe('default');
  });
  it('two pictures in one reply: the first does not wear what comes later', () => {
    const m = say(1, `${pic('Mari at home')}\n${pic('Mari {swimsuit} at sea')}`);
    const [first, second] = picTags(m.content);
    expect(now(chat([m]), { msg: m, key: first.key }).by).toBe('default');
    expect(now(chat([m]), { msg: m, key: second.key }).name).toBe('Swimsuit');
  });
  it('a picture that waited while you swiped is of its own version', () => {
    const was = `${pic('Mari {swimsuit} at sea')}\n${pic('Mari dries off')}`;
    const m = say(1, pic('Mari {bathrobe}'), { alts: [{ content: was }, { content: pic('Mari {bathrobe}') }] });
    expect(now(chat([m]), { msg: m, key: picTags(was)[1].key }).name).toBe('Swimsuit');
  });
  it('by hand: from the last reply on, until a later reply says something else; taken back, the old pictures keep it', () => {
    const c = chat([say(10, pic('Mari {swimsuit}')), { role: 'user', at: 11, content: 'x' }, say(20, pic('Mari {swimsuit} again'))]);
    c.wear = setWear(c, { id: 'p1' }, { words: 'yellow raincoat' }, 25);
    expect(now(c)).toMatchObject({ by: 'hand', words: 'yellow raincoat' });
    expect(now(c, { msg: c.messages[0], key: 'x' }).by).toBe('story');
    const drawn = now(c, { msg: c.messages[2], key: picTags(c.messages[2].content)[0].key });
    expect(drawn.sure).toBe(true);
    expect(ask('Mari {swimsuit} again', [mari], new Map([['p1', drawn]]))).toContain('yellow raincoat');
    c.messages.push(say(30, 'nothing'));
    expect(now(c).by).toBe('hand');
    c.wear = setWear(c, { id: 'p1' }, { story: true }, 35);
    expect(now(c).name).toBe('Swimsuit');
    expect(now(c, { msg: c.messages[2], key: 'x' }).words).toBe('yellow raincoat');
    c.wear = setWear(c, { id: 'p1' }, { outfit: 'School uniform' }, 36);
    expect(now(c)).toMatchObject({ by: 'hand', name: 'School uniform' });
    c.messages.push(say(40, pic('Mari {swimsuit}')));
    expect(now(c)).toMatchObject({ by: 'story', name: 'Swimsuit' });
    expect(wearUpTo({ ...c, messages: c.messages.slice(0, 1) })).toBeUndefined();
  });
  it('set and taken back at the same reply leaves nothing; an outfit that is gone counts for nothing', () => {
    const c = chat([say(1, 'a')]);
    c.wear = setWear(c, { id: 'p1' }, { outfit: 'Swimsuit' });
    expect(setWear(c, { id: 'p1' }, { story: true })).toBeUndefined();
    expect(now({ ...c, wear: [{ who: 'p1', outfit: 'Gone', since: 1, at: 1 }] }).by).toBe('default');
  });
  it('messages without a time, or with a clock set back', () => {
    const c = chat([say(undefined, pic('Mari {swimsuit}')), say(undefined, 'b')]);
    c.wear = setWear(c, { id: 'p1' }, { words: 'coat' });
    expect(now(c).words).toBe('coat');
    c.messages.push(say(undefined, pic('Mari {swimsuit}')));
    expect(now(c).name).toBe('Swimsuit');
  });
  it('hostile conv.wear', () => {
    expect(cleanWear([null, 3, { who: {} }, { who: 'a' }, { who: 'a', words: '{x}' }])).toEqual([{ who: 'a', words: 'x', since: 0, at: 0 }]);
    expect(cleanWear(Array.from({ length: 500 }, (_, i) => ({ who: 'p' + i, words: 'w' })))).toHaveLength(60);
    expect(cleanWear({})).toEqual([]);
  });
  it('for "Picture this": the clothes of who wrote it and whoever it names', () => {
    const m = say(1, 'Ren looks at her.');
    expect(clothesAt(chat([m]), [mari, ren, me], m)).toBe('Mari: white blouse, navy pleated skirt; Ren: grey suit');
    expect(clothesAt(chat([m]), [{ name: 'Mari', look: { words: 'a' } }], m)).toBe('');
  });
});

describe('what the model is told', () => {
  const cast = Array.from({ length: 99 }, (_, i) => ({ name: `Person${i} Tester`, aliases: i === 7 ? ['the smith'] : [], words: 'w', outfits: [{ name: 'Everyday', words: 'plain tunic' }, { name: 'Feast', words: 'fine robe', when: 'at a feast' }] }));
  const town = { id: 't', name: 'Town', look: cleanLook({ words: 'x', cast }) };
  it('nothing without outfits', () => expect(wearLines({ messages: [] }, [{ name: 'Mari', look: { words: 'a' } }])).toBe(''));
  it('who wears what, and what else there is', () => {
    expect(wearLines({ messages: [] }, [mari, me])).toBe('Mari: now "School uniform"; also "Swimsuit" (at the beach). Alex: now "Travel".');
  });
  it('of a big cast only who was named in the last six messages, eight at most', () => {
    const c = { messages: [say(1, 'Person3 went.'), ...Array.from({ length: 5 }, (_, i) => say(i + 2, 'talk')), { role: 'user', content: 'I greet the smith and Person42 Tester.' }] };
    expect(inScene(c, [town, me]).map((p) => p.name)).toEqual(['Person7 Tester', 'Person42 Tester', 'Alex']);
    const all = { messages: [say(1, cast.map((r) => r.name).join(', '))] };
    expect(inScene(all, [town, me])).toHaveLength(8);
    expect(inScene(all, [town, me]).at(-1).name).toBe('Alex');
  });
});

describe('✂ the clothes out of the appearance', () => {
  const words = '1girl, (long hair, black:1.2), school uniform, blue eyes, brown loafers';
  it('only the app cuts: every part stays as it is', () => {
    const p = lookParts(words);
    expect(p).toEqual(['1girl', '(long hair, black:1.2)', 'school uniform', 'blue eyes', 'brown loafers']);
    expect(splitLook(p, '3, 5')).toEqual({ body: '1girl, (long hair, black:1.2), blue eyes', clothes: 'school uniform, brown loafers' });
    expect(splitLook(p, '3. school uniform\n5. brown loafers')).toEqual(splitLook(p, '3, 5'));
    for (const a of ['NOTHING', '', 'none of them', '0, 99', null]) expect(splitLook(p, a)).toBeNull();
    expect(lookParts('a (b, c')).toEqual(['a (b', 'c']);
  });
  it('what one outfit cannot hold stays where it was', () => {
    const r = splitLook(['a'.repeat(200), 'b'.repeat(200)], '1,2');
    expect(r).toEqual({ body: 'b'.repeat(200), clothes: 'a'.repeat(200) });
  });
});

describe('outfits go along', () => {
  const p = { id: 'p1', name: 'Mari', cardMode: true, card: { name: 'Mari', description: 'd' }, look: cleanLook({ words: 'w', style: 's', portraits: ['happy'], outfits: [UNIFORM], cast: [{ name: 'Bo', words: 'b', pics: [], outfits: [SWIM] }] }) };
  it('with a card file: .json and .png write the look, one without outfits is as before', () => {
    const j = personaToCard(p, null);
    const look = cleanLook(j.data.extensions.chronicle.look);
    expect(look.outfits).toEqual([UNIFORM]);
    expect(look.cast[0].outfits).toEqual([SWIM]);
    expect(look.portraits).toBeUndefined();
    const x = openCharx(makeCharx(personaToCard(p, null, { keepPics: true }), { look: p.look }));
    const back = cleanLook((x.data || x.card?.data || x.json?.data || x.card).extensions.chronicle.look);
    expect([back.outfits, back.cast[0].outfits]).toEqual([[UNIFORM], [SWIM]]);
    expect(personaToCard({ ...p, look: { words: 'w' } }, null).data.extensions.chronicle).toBeUndefined();
  });
  it('with a shared chat: the hand choice finds its person under the new id', () => {
    const conv = { id: 'c1', title: 't', personaId: 'p1', userPersonaId: 'u1', messages: [{ role: 'user', content: 'a' }], wear: [{ who: 'p1', outfit: 'Swimsuit', since: 0, at: 1 }, { who: 'u1', words: 'coat', since: 0, at: 1 }] };
    const you = { id: 'u1', name: 'Alex', description: 'd' };
    const data = parseChatExport(JSON.stringify(buildChatExport(conv, { personas: [p], userPersonas: [you], defaultUserPersonaId: 'u1', lorebooks: [], memories: [] })));
    let n = 0;
    const plan = planChatImport(data, { personas: [{ id: 'p1', name: 'Other', prompt: 'x' }], userPersonas: [{ id: 'u9', name: 'Alex', description: 'd' }], lorebooks: [], newId: () => `new${++n}xxxxx`, newPersonaId: () => `p_new${++n}`, newMemoryId: () => `m${++n}` });
    expect(plan.conv.personaId).not.toBe('p1');
    expect(plan.conv.userPersonaId).toBe('u9');
    expect(cleanWear(plan.conv.wear).map((e) => e.who)).toEqual([plan.conv.personaId, plan.conv.userPersonaId]);
    expect(plan.addPersonas[0].look.outfits).toEqual([UNIFORM]);
  });
});

describe('the character tools', () => {
  const cur = { id: 'c1', name: 'Mari', character: true, card: { name: 'Mari', description: 'd', first_mes: 'Hi' }, look: { words: 'w', outfits: [UNIFORM], cast: [{ name: 'Bo', words: 'b', outfits: [SWIM] }] } };
  const edit = async (look) => {
    const calls = [];
    const r = await runCreatorTool('edit_persona', { persona: 'Mari', look }, { ask: async (q) => (calls.push(q), 'Change it'), creator: { find: () => cur, read: () => cur, edit: async (id, ch) => calls.push(ch) } });
    return { r, asked: calls[0], look: calls.at(-1).look };
  };
  it('set a character’s outfits, and you see them before you say yes', async () => {
    const e = await edit({ outfits: [{ name: 'Coat', words: 'long coat', when: 'in winter' }, { name: 'Bare' }, {}] });
    expect(e.look.outfits).toEqual([{ name: 'Coat', words: 'long coat', when: 'in winter' }, { name: 'Bare' }]);
    expect(e.asked).toContain('Coat (default), in winter: long coat');
    expect(e.r.result).toContain('2 of 3 kept');
    expect((await edit({ outfits: [] })).look.outfits).toEqual([]);
    await expect(edit({ outfits: 'coat' })).rejects.toThrow(/list/);
  });
  it('of a cast row, whole or one at a time; a row that says nothing of them is told apart from one that clears them', async () => {
    const e = await edit({ cast_changes: [{ name: 'Bo', outfits: [{ name: 'Robe', words: 'red robe' }] }] });
    expect(e.look.castChanges[0].set.outfits).toEqual([{ name: 'Robe', words: 'red robe' }]);
    expect(e.r.result).not.toContain('Not used');
    const c = await edit({ cast: [{ name: 'Bo', appearance: 'b' }, { name: 'Cy', appearance: 'c', outfits: [] }] });
    expect(c.look.cast.map((x) => x.outfits)).toEqual([undefined, []]);
  });
});
