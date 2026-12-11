import { describe, it, expect } from 'vitest';
import { cardPicHashes, cardPicHtml, cardPicText, isLocalPic, keepTextPics, localPicRefs, picHash, pointAtKept } from '../../src/cardpics.js';
import { runCreatorTool } from '../../src/creatortools.js';

// decision 430: pictures from the phone inside a character's greetings and description
const PNG = 'data:image/png;base64,AAAA';
const JPG = 'data:image/jpeg;base64,BBBB';
const files = { 'images/door.png': PNG, '/phone/Pictures/rain.jpg': JPG, '/root/out/door-copy.png': PNG };
const read = async (p) => {
  if (files[p]) return files[p];
  throw new Error(`${p}: not found`);
};

describe('pictures in character texts', () => {
  it('finds local pictures, not web, drawn or kept ones', () => {
    expect(isLocalPic('images/door.png')).toBe(true);
    expect(isLocalPic('/phone/Pictures/rain')).toBe(true);
    expect(isLocalPic('https://x.org/a.png')).toBe(false);
    expect(isLocalPic('card-pic:0123456789abcdef')).toBe(false);
    expect(isLocalPic('data:image/png;base64,AA')).toBe(false);
    expect(isLocalPic('notes')).toBe(false);
    const text = 'Hi.\n![the door](images/door.png)\n![](https://x.org/a.png)\n![rain](</phone/Pictures/rain.jpg> "title")\n![sky](imagine: a wide sky)\n<img alt="again" src="images/door.png">';
    expect(localPicRefs(text)).toEqual([
      { path: 'images/door.png', caption: 'the door' },
      { path: '/phone/Pictures/rain.jpg', caption: 'rain' },
    ]);
  });
  it('keeps each picture once and points the texts at the kept copies', async () => {
    const r = await keepTextPics({ first_mes: '*She opens it.* ![the door](images/door.png)', alternate_greetings: ['![rain](/phone/Pictures/rain.jpg)', 'Plain.'], description: '<img src="/root/out/door-copy.png" alt="same door">' }, read);
    const door = await picHash(PNG);
    const rain = await picHash(JPG);
    expect(door).toMatch(/^[0-9a-f]{16}$/);
    expect(r.texts.first_mes).toBe(`*She opens it.* ![the door](card-pic:${door})`);
    expect(r.texts.alternate_greetings).toEqual([`![rain](card-pic:${rain})`, 'Plain.']);
    // the same picture under another path is kept once
    expect(r.texts.description).toBe(`<img src="card-pic:${door}" alt="same door">`);
    expect(r.pics.map((p) => p.hash)).toEqual([door, rain]);
    expect(cardPicHashes(r.texts.first_mes + r.texts.description)).toEqual([door]);
    // nothing to keep: the texts as they were
    const none = await keepTextPics({ first_mes: 'Hi ![](https://x.org/a.png)' }, null);
    expect(none.pics).toEqual([]);
  });
  it('names every picture it cannot read, and keeps nothing', async () => {
    await expect(keepTextPics({ first_mes: '![a](images/door.png) ![b](gone.png) ![c](/phone/x.webp)' }, read)).rejects.toThrow(/gone\.png \(gone\.png: not found\); \/phone\/x\.webp/);
    await expect(keepTextPics({ first_mes: '![a](notes.png)' }, async () => 'data:text/plain;base64,AA')).rejects.toThrow('notes.png (not a picture)');
    await expect(keepTextPics({ first_mes: '![a](a.png)' }, null)).rejects.toThrow('cannot be used here');
  });
  it('the model reads a note with the caption; the page shows the picture', () => {
    const t = 'Hi. ![the old door](card-pic:0123456789abcdef) and <img class="x" src="card-pic:0123456789abcdef" alt="door"> and ![](card-pic:0123456789abcdef)';
    expect(cardPicText(t)).toBe('Hi. [picture: the old door] and [picture: door] and [picture]');
    expect(cardPicText('no pictures')).toBe('no pictures');
    expect(cardPicHtml('<p><img class="x" src="card-pic:0123456789abcdef" alt="door"></p>')).toBe('<p><img class="x" data-card-pic="0123456789abcdef" alt="door"></p>');
    expect(pointAtKept('![a](x.png)', new Map())).toBe('![a](x.png)');
  });
});

describe('the persona maker adds pictures to greetings and descriptions', () => {
  const mkCtx = () => {
    const calls = [];
    return {
      calls,
      ask: async (q) => (calls.push(['ask', q]), q.startsWith('Change') ? 'Change it' : 'Add it'),
      creator: {
        textPics: async (pics) => calls.push(['pics', pics]),
        character: async (c, img, rep) => (calls.push(['character', c, rep]), { name: c.data.name, updated: !!rep, lorebook: 0 }),
        persona: async (p) => (calls.push(['persona', p]), { updated: false }),
        edit: async (id, ch) => calls.push(['edit', id, ch]),
        find: () => null,
        list: () => [],
        read: () => ({ id: 'p_mira', name: 'Mira', character: true, card: { name: 'Mira', description: 'Tall.', first_mes: `Hi. ![door](card-pic:${'a'.repeat(16)})`, alternate_greetings: [] } }),
      },
    };
  };
  it('save_character keeps the pictures after the user agrees, and says so', async () => {
    const ctx = mkCtx();
    const card = { name: 'Mira', description: 'Tall. ![her](images/door.png)', first_mes: '*Rain.* ![rain](/phone/Pictures/rain.jpg)' };
    const r = await runCreatorTool('save_character', { card }, ctx, { imageFile: read });
    expect(ctx.calls.map((c) => c[0])).toEqual(['ask', 'pics', 'character']);
    expect(ctx.calls[0][1]).toContain('2 pictures in its texts (door.png, rain.jpg)');
    const saved = ctx.calls[2][1].data;
    expect(saved.first_mes).toBe(`*Rain.* ![rain](card-pic:${await picHash(JPG)})`);
    expect(saved.description).toContain('card-pic:');
    expect(ctx.calls[1][1].map((p) => p.url)).toEqual([PNG, JPG]);
    expect(r.result).toContain('The 2 pictures in its texts are kept in the app');
  });
  it('a path that cannot be read stops it before asking', async () => {
    const ctx = mkCtx();
    await expect(runCreatorTool('save_character', { card: { name: 'M', description: 'x', first_mes: '![a](lost.png)' } }, ctx, { imageFile: read })).rejects.toThrow('lost.png');
    expect(ctx.calls).toEqual([]);
  });
  it('edit_persona reads only the pictures it adds; a declined change keeps nothing', async () => {
    const ctx = mkCtx();
    const seen = [];
    const r = await runCreatorTool('edit_persona', { persona: 'Mira', add_greetings: ['![rain](/phone/Pictures/rain.jpg) It pours.'] }, ctx, { imageFile: (p) => (seen.push(p), read(p)) });
    expect(r.ok).toBe(true);
    expect(seen).toEqual(['/phone/Pictures/rain.jpg']);
    expect(ctx.calls.find((c) => c[0] === 'ask')[1]).toContain('a picture in its texts (rain.jpg)');
    const ed = ctx.calls.find((c) => c[0] === 'edit')[2].card;
    expect(ed.alternate_greetings[0]).toMatch(/^!\[rain\]\(card-pic:[0-9a-f]{16}\) It pours\.$/);
    expect(ed.first_mes).toBe(`Hi. ![door](card-pic:${'a'.repeat(16)})`);
    const no = mkCtx();
    no.ask = async () => 'not that one';
    await runCreatorTool('edit_persona', { persona: 'Mira', set: { first_mes: '![a](images/door.png)' } }, no, { imageFile: read });
    expect(no.calls.some((c) => c[0] === 'pics' || c[0] === 'edit')).toBe(false);
  });
  it('save_persona takes a picture in its description', async () => {
    const ctx = mkCtx();
    await runCreatorTool('save_persona', { name: 'Nova', prompt: 'You are Nova.', description: 'A guide ![nova](images/door.png)' }, ctx, { imageFile: read });
    expect(ctx.calls[0][1]).toContain('with a picture in its texts (door.png)');
    expect(ctx.calls.find((c) => c[0] === 'persona')[1].description).toMatch(/^A guide !\[nova\]\(card-pic:[0-9a-f]{16}\)$/);
  });
});
