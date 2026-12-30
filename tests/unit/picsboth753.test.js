import { describe, expect, it } from 'vitest';
import { cleanLook, picKey, picRequest } from '../../src/rppics.js';
import { wornNow } from '../../src/worn.js';
import { asksPicture, picGate } from '../../src/picturn.js';
import { withoutBraces } from '../../src/outfits.js';
import { holdParts } from '../../src/translate.js';

// The second look at 753 and 754 together: what models really write in the braces and without them, and what must not stay on
const look = (words, outfits, more = {}) => cleanLook({ words, outfits: outfits.map(([name, w]) => ({ name, words: w })), ...more });
const mari = { id: 'm', name: 'Mari', look: look('1girl', [['School uniform', 'white blouse, navy skirt'], ['Swimsuit', 'red one-piece'], ['Red dress', 'long velvet dress'], ['Casual', 'yellow hoodie']]) };
const ren = { id: 'r', name: 'Ren', look: look('1boy', [['Suit', 'grey three-piece'], ['Armor', 'steel plate']]) };
const all = [mari, ren];
const say = (p, cap = 'x') => ({ role: 'assistant', at: 1, personaId: 'm', content: `Hi.\n\n![${cap}](imagine: ${p})` });
/** The picture itself, and what each wears after it: '' – as before. */
const seen = (p, cap) => {
  const msg = say(p, cap);
  const worn = wornNow({ messages: [msg] }, all, { msg, key: picKey(p) });
  const after = wornNow({ messages: [msg] }, all);
  const next = (id) => (after.get(id).by === 'default' ? '' : after.get(id).words);
  return { img: picRequest({ prompt: p, caption: cap || 'x', key: picKey(p) }, all, [], worn).prompt, mari: next('m'), ren: next('r') };
};
const BLOUSE = 'white blouse, navy skirt';

describe('braces with more, or something else, in them', () => {
  it('a face, a pose, hair or a place are no clothes: the saved ones stay, and nothing of it stays on', () => {
    for (const t of ['smiling', 'happy', 'black hair, blue eyes', 'determined look', 'sitting', 'in the rain', '17, black hair', 'left', 'holding a red dress', 'barefoot', 'straw hat', 'glasses, tired']) {
      const r = seen(`Mari {${t}}, street`);
      expect(r.img, t).toBe(`1girl, ${BLOUSE}, ${t}, Mari, street`);
      expect(r.mari, t).toBe('');
    }
  });
  it('no word at all, or “the same”', () => {
    for (const t of ['none', 'N/A', 'unknown', 'she', '–', 'her usual outfit', 'the same outfit', 'same as before', 'what she is wearing now', 'still the same']) expect(seen(`Mari {${t}}, street`), t).toEqual({ img: `1girl, ${BLOUSE}, Mari, street`, mari: '', ren: '' });
    expect(seen('Mari {same, but soaked}').img).toBe(`1girl, ${BLOUSE}, soaked, Mari`);
    expect(seen('Mari {wet clothes}')).toEqual({ img: `1girl, ${BLOUSE}, wet clothes, Mari`, mari: '', ren: '' });
  });
  it('an outfit with a pose behind it, or found among other words: only the outfit stays on', () => {
    expect(seen('Mari {swimsuit, smiling, holding an umbrella}')).toMatchObject({ img: '1girl, red one-piece, smiling, holding an umbrella, Mari', mari: 'red one-piece' });
    expect(seen('Mari {black hair, blue eyes, red dress}').mari).toBe('long velvet dress');
    expect(seen('Mari {black leggings, long hair}')).toMatchObject({ mari: 'black leggings' });
    for (const t of ['outfit: swimsuit', 'wearing: swimsuit', 'she is wearing her swimsuit', 'changed into a swimsuit']) expect(seen(`Mari {${t}}`).mari, t).toBe('red one-piece');
  });
  it('an outfit in a state, or with one thing more', () => {
    expect(seen('Mari {torn school uniform}').mari).toBe(`${BLOUSE}, torn`);
    expect(seen('Mari in her soaked school uniform, rain').mari).toBe(`${BLOUSE}, soaked`);
    expect(seen('Mari {swimsuit with a towel around her hips}').mari).toBe('red one-piece, a towel around her hips');
    expect(seen('Mari {red dress and pearls}').mari).toBe('long velvet dress, pearls');
    expect(seen('Mari {striped swimsuit with a bow}').mari).toBe('striped swimsuit with a bow');
  });
  it('“uniform” is the only uniform there is, “armour” is armor', () => {
    for (const t of ['Mari {uniform}', 'Mari in uniform, class', 'Mari {her uniform, tired}']) expect(seen(t).mari, t).toBe(BLOUSE);
    expect(seen('Ren {armour}').ren).toBe('steel plate');
    expect(seen('Mari {dress}').mari).toBe('dress');
    expect(seen('Mari {maid uniform}').mari).toBe('maid uniform');
  });
  it('real clothes are still taken as they are written', () => {
    for (const t of ['torn white shirt, barefoot', 'flowing silk, gold ring', 'all black', 'naked', 'nothing', 'only a hat', 'wrapped in a towel', 'kebaya']) expect(seen(`Mari {${t}}`).mari, t).toBe(t);
  });
});

describe('whose braces', () => {
  it('the name inside them', () => {
    for (const t of ['{Mari: swimsuit}, {Ren: armor}, sea', 'At sea {Mari: swimsuit, Ren: armor}', '{Mari in a swimsuit; Ren in armor}, sea', '{Mari} {swimsuit}, {Ren} {armor}']) expect(seen(t), t).toMatchObject({ mari: 'red one-piece', ren: 'steel plate' });
    expect(seen('{Mari} in a red dress, ball').img).toBe('1girl, long velvet dress, Mari in a red dress, ball');
  });
  it('of both, or in the order of the names', () => {
    for (const t of ['Mari and Ren, both {swimsuit}, pool', 'Mari and Ren both in {swimsuit}', 'Mari and Ren {swimsuits}, pool']) {
      const r = seen(t);
      expect(r.mari, t).toBe('red one-piece');
      expect(r.ren, t).toMatch(/swimsuit/);
      expect(r.img, t).not.toMatch(/blouse|grey/);
    }
    for (const t of ['Mari and Ren on the sofa, she in {red dress}, he in {armor}', 'Mari & Ren: {red dress} & {armor}, ball', 'Mari {red dress} looks at Ren, who wears {armor}']) expect(seen(t), t).toMatchObject({ mari: 'long velvet dress', ren: 'steel plate' });
    expect(seen('Mari and Ren {suit}, dancing')).toMatchObject({ mari: '', ren: 'grey three-piece' });
  });
});

describe('clothes without braces that must not stay on', () => {
  it('somebody else’s, a thing’s, a part of what she wears', () => {
    for (const t of ['Mari hugging a boy in a school uniform, street', 'Mari hugs a man in a black suit', 'Mari and her brother, a boy wearing a blue jacket', 'Mari in front of a suit of armor, museum', 'Mari in torn clothes, alley']) {
      expect(seen(t).mari, t).toBe('');
      expect(seen(t).img, t).toContain(BLOUSE);
    }
    for (const t of ['Mari dancing, gown swirling, candles', 'Mari, uniform folded beside her, bath', 'Mari wearing nothing but a smile', 'Mari in black, funeral']) expect(seen(t).mari, t).toBe('');
    // still hers
    for (const [t, w] of [['Mari, a girl in a blue kimono', 'blue kimono'], ['Mari dancing, red dress swirling', 'long velvet dress'], ['Mari, bikini, sea', 'bikini'], ['Mari wearing nothing but a towel', 'towel']]) expect(seen(t).mari, t).toBe(w);
  });
  it('a part of the outfit she has on leaves that on in the picture too', () => {
    for (const t of ['Mari holding her skirt down', 'Mari dancing, skirt swirling', 'Mari buttoning her blouse']) expect(seen(t).img, t).toBe(`1girl, ${BLOUSE}, ${t}`);
    const at = (p, words) => picRequest({ prompt: p, caption: 'x', key: picKey(p) }, all, [], new Map([['m', { words }]])).prompt;
    expect(at('Mari dancing, skirt swirling', 'emerald ball gown')).toContain('emerald ball gown');
    expect(at('Mari dancing, skirt swirling', 'grey overalls')).not.toContain('overalls');
    expect(seen('Mari and Ren dancing, skirt swirling').img).toBe(`1girl, ${BLOUSE}, 1boy, grey three-piece, Mari and Ren dancing, skirt swirling`);
    for (const t of ['Mari without her skirt', 'Mari taking off her blouse', 'Mari in a skirt']) expect(seen(t).img, t).not.toContain('white blouse');
  });
  it('“wearing his jacket” behind “Ren’s shoulder” is Mari’s', () => {
    expect(seen("Mari leaning on Ren's shoulder, wearing his jacket")).toMatchObject({ mari: 'jacket', ren: '' });
  });
  it('an outfit’s name that is no garment', () => {
    for (const t of ['Mari in casual, park', 'Mari (Casual), park', 'Mari [casual], park']) expect(seen(t).mari, t).toBe('yellow hoodie');
    expect(seen('Mari in a casual pose').mari).toBe('');
  });
  it('people read every word that stood in the braces', () => {
    expect(withoutBraces('Mari {red dress, smiling}, sea')).toBe('Mari, red dress, smiling, sea');
  });
});

describe('asks for a picture, or tells the story', () => {
  const quiet = (list) => list.forEach((t) => expect(asksPicture(t), t).toBe(false));
  it('ordinary story sentences', () => {
    quiet(['I sit down next to her and wait.', 'I look at the old painting above the fireplace.', 'He looks like a ghost. What happened?', '"Show some respect!" I shout.', '*show up at her door with flowers*', '"Show him in," I tell the butler.', '"Let me see... I think it was Tuesday."', 'Let me see if the door is open.', 'Let us see what the day brings.', 'Let me see your hands!', '"Can I see you tomorrow?"', 'Can I see some ID?', 'I picture her laughing in the sun.', 'You get the picture.', 'What a picture-perfect day.', 'We reach a picturesque village.', 'The big picture is what matters.', 'We draw lots to decide who goes first.', 'I draw a card from the deck.', "It's a draw, she says.", 'I draw water from the well.', 'I draw the short straw.', 'I draw her into a kiss.', 'I draw the line at murder.', 'I draw a circle in the sand.', 'I draw my cloak tighter.', 'I draw on my cigarette.', 'I draw nearer to the fire.', 'Draw your weapon!', 'She was the image of her mother.', 'He is a photographer.', 'I snap a twig under my boot.', "Don't snap at me!", 'I snap the lock shut.', '"That sounds sketchy," I say.', 'We paint the fence together.', 'I show her the way to the station.', '"Show me the way out."', '"Show me where it hurts."', 'I imagine what he looks like now.', 'I wonder what it looks like inside.', 'Give me a look at that wound.', 'I want to see you again tomorrow.', 'I want to see the world.', 'I take a look at the map.', 'He is so selfish.', 'The movie was great, wasn’t it?', 'We walk into the art gallery.']);
  });
  it('in other languages', () => {
    quiet(['Ich zeige auf die Tür.', 'Sie zeigt nach Norden.', 'Ich gehe mit ihr ins Kino.', 'Das Mal auf seiner Haut brennt.', 'Er ist gebildet und freundlich.', 'Je montre la porte du doigt.', 'Elle regarde sa montre.', 'Muestra respeto.', 'Me siento a su lado.', 'La mostra apre alle nove.', 'Io mi siedo vicino a lei.', 'Pumasok ako sa bahay.', 'Kumain na tayo.', 'Obrażam się na niego.', 'Я сажусь рядом с ней.', '彼女の隣に座る。', '我走进房间。', '나는 방에 들어간다.', 'Eu sento ao lado dela.', 'Hij loopt naar huis.', 'Saya pulang ke rumah.', 'Tôi đi về nhà.']);
  });
  it('requests', () => {
    for (const t of ['Send me a photo!', 'send a pic', 'pics pls', 'show me', 'Show me your room', "show me what you're wearing", 'selfie?', 'Can I get a selfie?', 'draw me', 'draw us at the beach', 'Can you draw this scene?', 'Would you draw a map for me?', 'Take a picture of us', 'snap a photo of the sunset', 'let me see you', 'Can I see you in that dress?', 'lemme see', 'What do you look like?', 'photo', 'I want to see you!', 'I wanna see your face', "I'd love to see that", 'send me something sexy', 'send a snap', 'how do you look right now?', 'paint me a picture', 'paint a portrait of him', 'make an image of it', 'illustrate this moment', 'visualise it for me', '[picture please]', '(OOC: add a picture here)', 'generate a pic', 'gimme a peek', 'Show your new dress!', 'Show us the view', 'Turn on your camera', 'video call?', 'Let me have a look', 'Can I have a look?', 'Give us a look', 'a picture would be nice', 'render the scene', 'got any photos of the trip?', 'Kann ich dich sehen?', 'Zeig mal!', 'Déjame verte', 'Montre-moi ta robe', 'lihat dong']) expect(asksPicture(t), t).toBe(true);
  });
  it('long text is looked through quickly', () => {
    for (const s of ['i draw the long ', 'let me have a ', 'want to see your ', 'what do you ', 'show me the ', 'can i see a b c ', 'the image ', 'lass mich ']) {
      const t0 = performance.now();
      asksPicture(s.repeat(9000));
      expect(performance.now() - t0, s).toBeLessThan(150);
    }
  });
});

describe('“asked:” as models write it', () => {
  it('is believed, and never shown', () => {
    for (const cap of ['**asked:** me', '"asked:" me', '(asked) me', 'asked - me', '*Asked:* me']) expect(picGate({}).pass(`A ![${cap}](imagine: Mari) b`), cap).toBe('A ![me](imagine: Mari) b');
    expect(picGate({}).pass('A ![photo (asked): me](imagine: Mari) b')).toBe('A ![photo: me](imagine: Mari) b');
    expect(picGate({}).pass('A ![me](imagine: asked: Mari) b')).toBe('A ![me](imagine: Mari) b');
    expect(picGate({}).pass('A.\n\nasked: ![me](imagine: Mari)\n\nB.')).toBe('A.\n\n![me](imagine: Mari)\n\nB.');
    // not where it cannot be true, and not other words
    expect(picGate({ mark: false }).pass('A.\n\nasked: ![me](imagine: Mari)\n\nB.')).toBe('A.\n\nB.');
    expect(picGate({}).pass('A ![asked by the king, he bows](imagine: Mari) b')).toBe('A b');
    expect(picGate({}).pass('She asked: ![me](imagine: Mari) b')).toBe('She asked: b');
  });
});

describe('a translated chat', () => {
  it('a picture whose description has brackets in it comes back letter for letter', () => {
    expect(holdParts('Hi ![a](imagine: Mari {swimsuit}, beach (sunny), selfie) you').kept).toEqual(['![a](imagine: Mari {swimsuit}, beach (sunny), selfie)']);
  });
});
