import { describe, expect, it } from 'vitest';
import { cleanOutfits } from '../../src/outfits.js';
import { cleanLook, picKey, picRequest } from '../../src/rppics.js';
import { runCreatorTool } from '../../src/creatortools.js';
import { setWear, wearLines, wornNow } from '../../src/worn.js';

// what the reviewer of decision 753 found: clothes of a thing or of somebody else, clothes without braces that must stay on
const mari = { id: 'p1', name: 'Mari', look: cleanLook({ words: '1girl, black hair', outfits: [{ name: 'School uniform', words: 'white blouse, navy skirt' }, { name: 'Swimsuit', words: 'red one-piece' }] }) };
const ren = { id: 'p2', name: 'Ren', look: cleanLook({ words: '1boy, blond', outfits: [{ name: 'Suit', words: 'grey suit' }] }) };
const all = [mari, ren];
const ask = (prompt, people = [mari], worn = null, caption = '') => picRequest({ prompt, caption, key: picKey(prompt) }, people, [], worn).prompt;
const pic = (p, cap = 'x') => `Text.\n\n![${cap}](imagine: ${p})`;
const say = (at, content, more = {}) => ({ role: 'assistant', at, content, personaId: 'p1', ...more });
const now = (messages, who = 'p1', at) => wornNow({ messages }, all, at).get(who);

describe('clothes that are not what this person wears', () => {
  it('a thing: a shop, a rack, what hangs there or is held', () => {
    for (const t of ['Mari outside a dress shop', 'Mari by the coat rack', 'Mari holding a red dress on a hanger', 'Mari folding shirts at the laundry', 'Mari looking at a wedding dress in a window', 'Mari in New Jersey', 'Mari carries the wet coats inside', 'Mari asleep, a coat hanging on the door', 'Mari wearing her hair in a bun', 'Mari wearing a bandage on her arm', 'Mari in her usual clothes, reading', 'Mari im Café, 服务员 beside her']) expect(ask(t), t).toContain('white blouse');
  });
  it('still hers: worn while something else is held', () => {
    for (const t of ['Mari holding an umbrella in a red dress', 'Mari holding her dress down', 'Mari, a young woman in a red dress', 'Mari, a girl in a kimono beside a window', 'Mari wearing nothing but a smile', 'Mari, coat draped over her shoulders', 'Mari and her cat, both hands in her coat pockets', 'Mari in bed, clothes scattered on the floor']) expect(ask(t), t).not.toContain('white blouse');
  });
  it('somebody else’s', () => {
    for (const t of ['Mari at the bar, a man in a dark suit behind her', 'Mari surrounded by guards in black uniforms', 'Mari talking to a stranger in a long coat', 'Mari and an old man in a suit', 'a crowd in summer dresses, Mari in front']) expect(ask(t), t).toContain('white blouse');
    const held = ask('Mari holding Ren’s coat', all);
    expect(held).toContain('white blouse');
    expect(held).toContain('grey suit');
    const lent = ask("Mari wearing Ren's shirt", all);
    expect(lent).not.toContain('white blouse');
    expect(lent).toContain('grey suit');
    expect(ask("Ren's torn shirt flaps in the wind, Mari watches", all)).not.toContain('grey suit');
  });
});

describe('the caption names them, the description does not', () => {
  it('its clothes and its braces are still theirs', () => {
    expect(ask('a young woman in a green bikini, sea', [mari], null, 'Mari at the beach')).not.toContain('white blouse');
    expect(ask('on a bench {swimsuit}', [mari], null, 'Mari rests')).toBe('1girl, black hair, red one-piece, on a bench');
    expect(now([say(1, pic('on a bench {swimsuit}', 'Mari rests'))]).name).toBe('Swimsuit');
  });
  it('clothes only the caption tells of', () => {
    const p = ask('Mari twirls at the mirror', [mari], null, 'Mari in a new yellow sundress');
    expect(p).toContain('yellow sundress');
    expect(p).not.toContain('white blouse');
  });
});

describe('clothes without braces', () => {
  it('a saved outfit by its name brings its words', () => {
    expect(ask('Mari in her swimsuit by the sea')).toContain('red one-piece');
    expect(ask('Mari in a striped swimsuit by the sea')).not.toContain('red one-piece');
  });
  it('stay on for the next picture, until the story changes them', () => {
    const c = [say(1, pic('Mari in a red dress, dancing')), say(3, pic('Mari waves'))];
    expect(now(c)).toMatchObject({ by: 'story', words: 'red dress' });
    expect(wearLines({ messages: c }, [mari])).toContain('Mari: now red dress; has "School uniform", "Swimsuit".');
    for (const [t, w] of [['Mari wearing a torn white shirt and boots, storm', 'torn white shirt and boots'], ['Mari, dusk, long black evening gown', 'long black evening gown'], ['Mari dressed in a grey suit walking home', 'grey suit'], ['Mari and Ren in yukatas', 'yukatas'], ['Mari naked in the bath', 'naked'], ['Mari and Ren on the pier, both wearing raincoats', 'raincoats'], ['Mari in her swimsuit', 'red one-piece'], ['Mari wearing red at the bar', 'red'], ["Mari in Bob's old shirt", 'old shirt'], ['Mari in a leather coat of deep brown', 'leather coat'], ['Mari wearing a black leather jacket over a white t-shirt, jeans, night', 'black leather jacket over a white t-shirt, jeans']]) expect(now([say(1, pic(t))])?.words, t).toBe(w);
    c.push(say(5, pic('Mari {school uniform}')));
    expect(now(c).name).toBe('School uniform');
  });
  it('words it cannot take apart count for that picture only', () => {
    for (const t of ['Mari outside a dress shop', 'Mari twirling her skirt', 'Mari throws a shirt at Bob', 'Mari wearing what she wore yesterday', 'Mari and Ren, she in a kimono, he in a suit', 'Mari changing clothes', 'Mari holding a red dress', 'Mari talking to a man in a suit']) expect(now([say(1, pic(t))]).by, t).toBe('default');
    expect(now([say(1, pic('Mari in a red dress beside Ren'))], 'p2').by).toBe('default');
  });
  it('what you set by hand afterwards beats them', () => {
    const c = { messages: [say(1, pic('Mari in a red dress'))] };
    c.wear = setWear(c, { id: 'p1' }, { outfit: 'Swimsuit' });
    expect(wornNow(c, all).get('p1')).toMatchObject({ by: 'hand', name: 'Swimsuit' });
  });
});

describe('nobody with outfits: letter for letter as before', () => {
  it('also with braces, which some image models take for “more of this”', () => {
    const old = [{ id: 'a', name: 'Mari', look: { words: 'black hair' } }];
    expect(ask('Mari {{smiling}}, {school uniform}, dusk', old)).toBe('black hair, Mari {{smiling}}, {school uniform}, dusk');
  });
});

describe('long and hostile', () => {
  it('a chat of 3,000 pictures is walked quickly, and hostile text too', () => {
    const c = Array.from({ length: 3000 }, (_, i) => say(i + 1, pic(`Mari on the roof number ${i}, soft light, a man in the crowd, wind in the trees, dusk, ${'gold light, '.repeat(20)}`)));
    const t0 = performance.now();
    expect(now(c).by).toBe('default');
    expect(performance.now() - t0).toBeLessThan(1500);
    for (const t of ['holding a '.repeat(90), 'with a man '.repeat(90), 'a a a a '.repeat(120) + 'dress', 'and a man in a '.repeat(60), 'Mari in '.repeat(120), 'wearing and '.repeat(80), 'dress and '.repeat(95), 'Mari ' + 'red '.repeat(240) + 'dress']) {
      const t1 = performance.now();
      ask(t, all);
      now([say(1, pic(t))]);
      expect(performance.now() - t1, t.slice(0, 20)).toBeLessThan(200);
    }
  });
  it('odd names and lists', () => {
    const o = cleanOutfits([{ name: '__proto__', words: 'a' }, { name: 'constructor', words: 'b' }, { name: '<img src=x onerror=alert(1)>', words: '<b>x</b>' }, { name: { a: 1 }, words: ['x'] }]);
    expect(o.map((x) => x.name).slice(0, 2)).toEqual(['__proto__', 'constructor']);
    const p = { id: '__proto__', name: 'constructor', look: cleanLook({ words: 'w', outfits: o }) };
    expect(ask('constructor {constructor} waves', [p])).toBe('w, b, constructor waves');
    expect(cleanOutfits(Array.from({ length: 2e5 }, () => ({ name: 'a', words: 'b' })))).toHaveLength(12);
  });
});

describe('braces and names', () => {
  it('a place’s name between the name and the braces is nobody else', () => {
    expect(ask('Mari dancing at the Harbour Café {swimsuit}')).toBe('1girl, black hair, red one-piece, Mari dancing at the Harbour Café');
    expect(ask('Mari in Tokyo {swimsuit}, Ren in Osaka {torn shirt}', all)).toBe('1girl, black hair, red one-piece, 1boy, blond, torn shirt, Mari in Tokyo, Ren in Osaka');
    expect(ask('Mari with Bob {red shirt}')).toBe('1girl, black hair, white blouse, navy skirt, Mari with Bob, red shirt');
  });
  it('the red dress “from before”', () => {
    expect(ask('Mari {the swimsuit from before}')).toContain('red one-piece');
  });
  it('in a big group whoever wrote lately is told of, also when nobody says their name', () => {
    const many = Array.from({ length: 12 }, (_, i) => ({ id: `g${i}`, name: `Member${i}`, look: cleanLook({ words: 'w', outfits: [{ name: 'A', words: 'a' }] }) }));
    expect(wearLines({ messages: [{ ...say(1, 'I nod.'), personaId: 'g11' }] }, many)).toContain('Member11:');
  });
});

describe('the character tools', () => {
  it('a list nobody can read does not clear the outfits', async () => {
    const cur = { id: 'c1', name: 'Mari', character: true, card: { name: 'Mari', description: 'd', first_mes: 'Hi' }, look: mari.look };
    let changed = null;
    const edit = (look) => runCreatorTool('edit_persona', { persona: 'Mari', look }, { ask: async () => 'Change it', creator: { find: () => cur, read: () => cur, edit: async (id, ch) => (changed = ch) } });
    await expect(edit({ outfits: ['Coat: long coat'] })).rejects.toThrow(/name and words/);
    await expect(edit({ cast_changes: [{ name: 'Bo', outfits: [{}] }] })).rejects.toThrow(/name and words/);
    expect(changed).toBeNull();
    await edit({ outfits: [] });
    expect(changed.look.outfits).toEqual([]);
  });
});
