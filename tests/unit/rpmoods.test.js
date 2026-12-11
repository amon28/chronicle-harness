import { describe, expect, it } from 'vitest';
import { cleanExpressions, guessMood, moodPrompt, moodsOf, MOOD_NAMES, portraitKey, portraitMood, portraitOf } from '../../src/rpmoods.js';
import { cleanLook, picRequest, picStreamText, picTags, withPicSlots } from '../../src/rppics.js';

// decision 414: expression portraits, and scene pictures as the chat's background
describe('guessMood', () => {
  it('reads the mood from what the character does and says', () => {
    expect(guessMood('*She grins and laughs, clapping her hands.* "That is wonderful!"')).toBe('happy');
    expect(guessMood('*Tears roll down her cheeks as she sobs quietly.*')).toBe('sad');
    expect(guessMood('*He glares at you, fists clenched.* "Get out."')).toBe('angry');
    expect(guessMood('*She gasps, eyes widening.* "You came back?"')).toBe('surprised');
    expect(guessMood('*Her cheeks flush and she looks away, flustered.*')).toBe('embarrassed');
    expect(guessMood('*He trembles, backing into the corner, afraid.*')).toBe('scared');
    expect(guessMood('*She tilts her head, pondering the map.* "Hmm."')).toBe('thinking');
  });
  it('nothing clear, a cue said in passing, or a negated one → neutral', () => {
    expect(guessMood('"The road north leads to the city."')).toBe('neutral');
    expect(guessMood('"I am happy to help."')).toBe('neutral'); // one plain word is not enough
    expect(guessMood('*She does not smile.* "Fine."')).toBe('neutral');
    expect(guessMood('')).toBe('neutral');
  });
  it('where the character ends up counts more, and picture tags or choices are not read', () => {
    expect(guessMood('*She laughs at first.* Then the letter. *Her face falls and tears well up as she sobs.*')).toBe('sad');
    expect(guessMood('![a smiling girl](imagine: smiling, grinning, laughing) "Here."<choices>Laugh\nSmile</choices>')).toBe('neutral');
  });
});

describe('portraits', () => {
  it('a mood is shown only when drawn; else the neutral one, else none', () => {
    const happy = '*She grins and laughs.*';
    expect(portraitMood(happy, ['neutral', 'happy'])).toBe('happy');
    expect(portraitMood(happy, ['neutral'])).toBe('neutral');
    expect(portraitMood(happy, ['sad'])).toBe(null);
    expect(portraitMood(happy, [])).toBe(null);
  });
  it("the prompt is the look with the mood, upper body, and the look's leave-outs", () => {
    expect(moodPrompt({ words: '1girl, red hair', negative: 'hat' }, 'sad')).toEqual({
      prompt: '1girl, red hair, upper body portrait, looking at viewer, sad expression, teary eyes, downcast, simple background',
      negative: 'blurry, text, watermark, extra fingers, deformed, hat',
    });
  });
  it('kept with the character art, under a key that leads back to the character', () => {
    expect(portraitKey('p_abc', 'happy')).toBe('p_abc.mood.happy');
    expect(portraitOf('p_abc.mood.happy')).toEqual({ personaId: 'p_abc', mood: 'happy' });
    expect(portraitOf('p_abc')).toBe(null);
    expect(portraitOf('p_abc.mood.smug')).toEqual({ personaId: 'p_abc', mood: 'smug' }); // its own expression (443)
  });
  it('a look keeps only real moods, in order', () => {
    expect(cleanLook({ words: 'x', portraits: ['sad', 'bogus', 'neutral'] }).portraits).toEqual(['neutral', 'sad']);
    expect(cleanLook({ portraits: [] })).toBe(undefined);
    expect(MOOD_NAMES).toHaveLength(8);
  });
});

// decision 443: a character's own expressions
describe('own expressions', () => {
  const look = { words: '1girl, red hair', expressions: [{ name: 'Smug', draw: 'smirking, half-lidded eyes', cues: ['smirk', 'scoff'] }, { name: 'happy', draw: 'beaming, eyes closed' }] };
  it('are cleaned: one lowercase word, what to draw, cue words; no repeats, at most 12', () => {
    expect(cleanExpressions([{ name: 'Very Smug!', draw: '  a  b ', cues: 'Smirk, x, scoff ' }, { name: 'verysmug', draw: 'again' }, { name: 'q' }, { name: 'empty' }])).toEqual([{ name: 'verysmug', draw: 'a b', cues: ['smirk', 'scoff'] }]);
    expect(cleanExpressions(Array.from({ length: 20 }, (_, i) => ({ name: 'mood' + 'abcdefghijklmnopqrst'[i], draw: 'x' })))).toHaveLength(12);
    expect(cleanExpressions('nope')).toEqual([]);
  });
  it('come after the built-in moods; a built-in name changes how it is drawn', () => {
    expect(moodsOf(look).map((m) => m[0])).toEqual([...MOOD_NAMES, 'smug']);
    expect(moodPrompt(look, 'smug').prompt).toBe('1girl, red hair, upper body portrait, looking at viewer, smirking, half-lidded eyes, simple background');
    expect(moodPrompt(look, 'happy').prompt).toContain('beaming, eyes closed');
    expect(moodPrompt({ words: 'x', expressions: [{ name: 'sleepy', cues: ['yawn'] }] }, 'sleepy').prompt).toContain('Sleepy expression');
  });
  it('a reply shows one by its cues; the look keeps its portrait', () => {
    expect(guessMood('*She smirks at you and scoffs.*', look.expressions)).toBe('smug');
    expect(guessMood('*She smirks at you and scoffs.*')).toBe('neutral');
    expect(portraitMood('*A smirk.* *Another smirk.*', ['neutral', 'smug'], look.expressions)).toBe('smug');
    const kept = cleanLook({ ...look, portraits: ['smug', 'gone', 'sad'] });
    expect(kept.portraits).toEqual(['sad', 'smug']);
    expect(kept.expressions.map((o) => o.name)).toEqual(['smug', 'happy']);
  });
});

describe('scene tags', () => {
  const text = '*They reach the mill.*\n\n![Scene: the old mill](imagine: an old watermill at dusk, mossy stones)\n\n![Seraphina waves](imagine: Seraphina waving)';
  it('a caption starting with "scene" makes a scene tag, with the word taken off the caption', () => {
    const [a, b] = picTags(text);
    expect(a).toMatchObject({ caption: 'the old mill', prompt: 'an old watermill at dusk, mossy stones', scene: true });
    expect(b.scene).toBeUndefined();
    expect(a.key).not.toBe(picTags('![x](imagine: an old watermill at dusk, mossy stones)')[0].key); // not the same picture as a plain tag
    expect(withPicSlots(text, 'n').tags.map((t) => !!t.scene)).toEqual([true, false]);
    expect(picTags('![scenery](imagine: hills)')[0].scene).toBeUndefined();
    expect(picTags('![scene](imagine: hills)')[0]).toMatchObject({ caption: '', scene: true });
  });
  it("drawn as the place alone, tall like the screen, with no one's look", () => {
    const [a] = picTags(text);
    expect(picRequest(a, [{ name: 'Seraphina', look: { words: 'auburn hair', seed: 3 } }])).toEqual({
      prompt: 'an old watermill at dusk, mossy stones, scenery, no humans',
      negative: 'blurry, text, watermark, extra fingers, deformed, people, person, character',
      shape: 'portrait',
      who: [],
    });
  });
  it('while written, a scene tag shows as the place', () => {
    expect(picStreamText('![scene: the mill](imagine: a mill)')).toBe('*🏞 the mill*');
  });
});

// decision 415
describe('photo tags and lorebook picture words', () => {
  it('a photo tag: its caption without the word, a phone photo with the look, tall', () => {
    const [t] = picTags('![photo: me at the beach](imagine: Mira on the beach, waving)');
    expect(t).toMatchObject({ caption: 'me at the beach', photo: true });
    expect(picTags('![selfie](imagine: Mira)')[0].photo).toBe(true);
    expect(picTags('![photography](imagine: x)')[0].photo).toBeUndefined();
    expect(picRequest(t, [{ name: 'Mira', look: { words: 'red hair' } }])).toMatchObject({ prompt: 'smartphone photo, candid snapshot, red hair, Mira on the beach, waving', shape: 'portrait' });
    expect(picRequest(t, [{ name: 'Mira', look: { words: 'red hair', shape: 'square' } }]).shape).toBe('square'); // the look's shape wins
    expect(picStreamText('![photo: hi](imagine: x)')).toBe('*📷 hi*');
  });
  it("an entry named by the picture brings its words (whole words, any case, /regex/), at most three, not off ones", async () => {
    const { loreWords } = await import('../../src/rppics.js');
    const e = (keys, pic, more = {}) => ({ keys, pic, ...more });
    const list = [e(['Black Tower'], 'black stone tower'), e(['/mill(s)?/i'], 'old watermill'), e(['Inn'], 'cozy inn'), e(['cave'], 'dark cave', { enabled: false }), e(['Tower'], 'no pic', { pic: '' })];
    expect(loreWords(list, 'at the black tower by the mills')).toEqual(['black stone tower', 'old watermill']);
    expect(loreWords(list, 'at the Innkeeper, in a cave')).toEqual([]);
    expect(loreWords([e(['Rose'], 'a red rose', { caseSensitive: true })], 'a rose')).toEqual([]);
    expect(loreWords([e(['/[bad/'], 'x')], 'bad')).toEqual([]);
    expect(loreWords([1, 2, 3, 4].map((i) => e(['k' + i], 'w' + i)), 'k1 k2 k3 k4')).toEqual(['w1', 'w2', 'w3']);
    const [scene] = picTags('![scene: the tower](imagine: the black tower at night)');
    expect(picRequest(scene, [], list).prompt).toBe('black stone tower, the black tower at night, scenery, no humans');
  });
});
