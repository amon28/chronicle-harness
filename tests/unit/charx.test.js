import { describe, expect, it } from 'vitest';
import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate';
import { makeCharx, picKind, pointTexts } from '../../src/charx.js';
import { personaToCard, readCard } from '../../src/cards.js';

// decision 613: a character with its pictures in one file
const pic = (n, head = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]) => Uint8Array.from([...head, ...Array(20).fill(n)]);
const url = (b, mime = 'image/png') => `data:${mime};base64,${Buffer.from(b).toString('base64')}`;
const jpg = pic(9, [0xff, 0xd8, 0xff, 0xe0]);
const H = '0123456789abcdef';
const persona = {
  name: 'Mira',
  prompt: 'x',
  card: { description: `A witch. ![her door](card-pic:${H})`, first_mes: `Hi <img src="card-pic:${H}" alt="door">`, alternate_greetings: ['![gone](card-pic:ffffffffffffffff) Hey'], extensions: { talkativeness: 0.5, chronicle: { stage: { name: 'old', html: 'OLD' } } } },
  look: { words: '1girl', portraits: ['happy'], cast: [{ name: 'Ren', pics: ['cp_aaaaaaaa', 'cp_gone1234'], voice: { name: 'v' } }, { name: 'Bo' }] },
};
const make = (p = persona, o = {}) => makeCharx(personaToCard(p, null, { keepPics: true, ...o }), { icon: url(pic(1)), portraits: { happy: url(jpg, 'image/jpeg') }, cast: { cp_aaaaaaaa: url(pic(3)) }, text: { [H]: url(pic(4)) }, look: p.look });
const open = (bytes) => readCard(new File([bytes], 'mira.charx'));

describe('.charx with the pictures', () => {
  it('the pictures go into the file as Character Card V3 wants them', () => {
    const z = unzipSync(make());
    const j = JSON.parse(strFromU8(z['card.json']));
    expect([j.spec, j.spec_version]).toEqual(['chara_card_v3', '3.0']);
    expect(j.data.assets.map((a) => [a.type, a.name, a.ext])).toEqual([['icon', 'main', 'png'], ['emotion', 'happy', 'jpg'], ['x_cast', 'cast-1', 'png'], ['x_text', H, 'png']]);
    for (const a of j.data.assets) expect(z[a.uri.replace('embeded://', '')]).toBeTruthy();
    expect(JSON.stringify(j)).not.toContain('card-pic:');
    expect(j.data.alternate_greetings).toEqual(['[picture: gone] Hey']); // one no longer in the app
    // the look goes along, the voices do not; an old stage does not come back
    expect(j.data.extensions.chronicle).toEqual({ look: { words: '1girl', cast: [{ name: 'Ren', pics: ['assets/x_cast/images/cast-1.png'] }, { name: 'Bo' }] } });
    expect(j.data.extensions.talkativeness).toBe(0.5);
  });
  it('and come back out of it', async () => {
    const r = await open(make());
    expect(r.card.name).toBe('Mira');
    expect(r.image.type).toBe('image/png');
    expect(r.pics.portraits).toEqual({ happy: url(jpg, 'image/jpeg') });
    expect(r.pics.files['assets/x_cast/images/cast-1.png']).toBe(url(pic(3)));
    const at = `assets/x_text/images/${H}.png`;
    expect(r.pics.files[at]).toBe(url(pic(4)));
    const card = pointTexts(r.card, { [at]: 'aaaabbbbccccdddd' });
    expect(card.description).toBe('A witch. ![her door](card-pic:aaaabbbbccccdddd)');
    expect(card.first_mes).toBe('Hi <img src="card-pic:aaaabbbbccccdddd" alt="door">');
    expect(pointTexts(r.card, {}).description).toBe('A witch. [picture: her door]');
  });
  it('one from another app: its names for moods, and only pictures it names', async () => {
    const card = { spec: 'chara_card_v3', data: { name: 'Bo', first_mes: '![x](embeded://assets/other/a.png)', assets: [{ type: 'emotion', uri: 'embeded://assets/joy.png', name: 'joy' }, { type: 'emotion', uri: 'embeded://assets/page.png', name: 'anger' }, { type: 'emotion', uri: 'https://x.org/a.png', name: 'sad' }] } };
    const r = await open(zipSync({ 'card.json': strToU8(JSON.stringify(card)), 'assets/joy.png': pic(1), 'assets/page.png': strToU8('<html><script>1</script></html>'), 'assets/other/a.png': pic(2), 'assets/unnamed.png': pic(3) }));
    expect(Object.keys(r.pics.portraits)).toEqual(['happy']);
    expect(Object.keys(r.pics.files)).toEqual(['assets/other/a.png']);
    expect(r.left).toBe(1); // the page that calls itself a picture
    expect(r.image).toBeTruthy(); // no icon named: a picture of the file, as before
    await expect(open(zipSync({ 'x.txt': strToU8('a') }))).rejects.toThrow('card.json missing');
  });
  it('a picture is known by its bytes', () => expect([picKind(pic(1)).ext, picKind(jpg).ext, picKind(strToU8('<svg xmlns="http://x">')), picKind(null)]).toEqual(['png', 'jpg', null, null]));
});

describe('PNG and JSON', () => {
  it('say the caption where a kept picture was', () => {
    const d = personaToCard(persona).data;
    expect([d.description, d.first_mes, d.alternate_greetings[0]]).toEqual(['A witch. [picture: her door]', 'Hi [picture: door]', '[picture: gone] Hey']);
    expect(d.extensions).toEqual({ talkativeness: 0.5 });
  });
  it('take the stage along, and only as text', async () => {
    const stage = { id: 'st_1', name: 'Dice', about: 'Rolls', html: '<b>hi</b>', at: 1 };
    const j = personaToCard(persona, null, { stage });
    expect(j.data.extensions.chronicle).toEqual({ stage: { name: 'Dice', about: 'Rolls', html: '<b>hi</b>' } });
    const r = await readCard(new File([JSON.stringify(j)], 'a.json'));
    expect(r.card.extensions.chronicle.stage.html).toBe('<b>hi</b>');
    expect(JSON.parse(strFromU8(unzipSync(make(persona, { stage }))['card.json'])).data.extensions.chronicle).toMatchObject({ stage: { name: 'Dice' }, look: { words: '1girl' } });
  });
});
