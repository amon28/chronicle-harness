import { describe, expect, it } from 'vitest';
import { guessMood, moodAnchors, moodClue, moodText, nearestMood, MOOD_NAMES } from '../../src/rpmoods.js';
import { cueLang, MOOD_CUES } from '../../src/moodcues.js';
import { cleanAppearance } from '../../src/rppics.js';

// decision 613: portraits for replies in other languages
const SAID = {
  es: { happy: '*Ella sonríe y ríe con ganas.* "¡Qué bien que estés aquí!"', sad: '*Las lágrimas caen y ella solloza en silencio.*', scared: '*Tiembla de miedo y se esconde.* "¿Quién está ahí?"' },
  pt: { happy: '*Ela sorri para você.* "Que bom que você veio!"', embarrassed: '*Ela desvia o olhar, envergonhada.* "Não é nada."' },
  fr: { happy: '*Elle sourit et éclate de rire.* "Tu es là !"', surprised: '*Il écarquille les yeux, surpris.* "Vous ici ?"', embarrassed: '*Elle rougit et baisse les yeux.* "Ce n\'est rien."' },
  de: { angry: '*Er ist wütend und ballt die Fäuste.* "Das ist nicht dein Ernst!"', thinking: '*Sie denkt nach und legt den Kopf schief.* "Hm, ich weiß nicht."' },
  it: { sad: '*Lei piange, con le lacrime agli occhi.* "Non è giusto."', scared: '*Trema di paura.* "Chi è?" dice lei.' },
  ru: { happy: '*Она улыбается и смеётся.* «Привет!»', angry: '*Он сердито рычит.* «Уходи».' },
  ja: { embarrassed: '*彼女は頬を染めて目を逸らす。*「べ、別に…」', surprised: '*驚いて目を見開く。*「えっ?」' },
  zh: { scared: '*她害怕地颤抖着。*“谁在那里?”', happy: '*她微笑着看着你。*“你来了。”' },
  ko: { sad: '*그녀는 눈물을 흘리며 흐느낀다.* "가지 마."', happy: '*그가 환하게 웃으며 손을 흔든다.* "왔구나!"' },
  id: { angry: '*Dia marah dan melotot ke arahmu.* "Pergi dari sini!"', happy: '*Dia tersenyum dan tertawa.* "Kamu datang juga!"' },
  tl: { surprised: '*Nagulat siya at nanlaki ang mga mata.* "Ikaw ba \'yan?"', happy: '*Ngumiti siya sa iyo.* "Buti at dumating ka!"' },
};
describe('moods in other languages', () => {
  for (const [lang, moods] of Object.entries(SAID))
    it(lang, () => {
      for (const [mood, text] of Object.entries(moods)) expect([cueLang(text), guessMood(text)], text).toEqual([lang, mood]);
    });
  it('every language has every mood, and no word twice', () => {
    for (const [l, moods] of Object.entries(MOOD_CUES)) {
      expect(Object.keys(moods), l).toEqual(MOOD_NAMES.filter((m) => m !== 'neutral'));
      const all = Object.values(moods).flat();
      expect(new Set(all).size, l).toBe(all.length);
      for (const w of all) expect(w, l).toBe(w.toLowerCase());
    }
  });
  it('a "not" before it, and words that only look like one', () => {
    expect(guessMood('*Ella no sonríe.* "Está bien, no es nada."')).toBe('neutral');
    expect(guessMood('*Sie lächelt nicht mehr und schaut aus dem Fenster.*')).not.toBe('sad');
    expect(guessMood('*Er trinkt ein Glas Wein und isst das Brot mit der Suppe.*')).toBe('neutral'); // Wein, not weinen
    expect(guessMood('*Le train arrive et elle prend son sac rouge.*')).toBe('neutral'); // rouge, not rougit
    expect(guessMood('*O trem chega e ela pega a mala do chão com calma.*')).toBe('neutral'); // trem, not treme
    // English beginnings are not looked for in them ("hum" in humo, "stun" in Stunde)
    expect(guessMood('*Eine Stunde später ist er mit dem Rad da, und sie ist nicht mehr hier.*')).toBe('neutral');
  });
  it('English stays as it was, also with a foreign word in it', () => {
    expect([cueLang('*She says hello and looks at the ramen.* "Oishii! 美味しい!"'), cueLang('Hmm.'), cueLang('')]).toEqual(['en', 'en', 'en']);
    expect(guessMood('*She grins at you.* "Señor, the taxi is here."')).toBe('happy');
  });
  it('the character’s own cues work in any language', () => expect(guessMood('*Ella está con su gato y bosteza.*', [{ name: 'sleepy', cues: ['bostez'] }])).toBe('sleepy'));
});

describe('by meaning, when no word was found', () => {
  it('knows when it does not know', () => {
    expect(moodClue('*She smiles at you.*')).toEqual({ mood: 'happy', sure: true });
    expect(moodClue('*She sets the cup down.*')).toEqual({ mood: 'neutral', sure: false });
  });
  it('compares the last actions with one sentence a mood that has a portrait', () => {
    expect(moodText('*He walks in slowly.* "Hello." ![x](imagine: y) *His shoulders drop.*<choices>a</choices>')).toBe('He walks in slowly. His shoulders drop.');
    expect(moodText('Ok.')).toBe('');
    expect(moodAnchors(['sad', 'smug'], [{ name: 'smug', draw: 'smirking' }]).map((a) => a[0])).toEqual(['neutral', 'sad', 'smug']);
  });
  it('shows a mood only when it stands clear of calm and of the next', () => {
    expect(nearestMood([['neutral', 0.3], ['sad', 0.45], ['happy', 0.2]])).toBe('sad');
    expect(nearestMood([['neutral', 0.43], ['sad', 0.45]])).toBe(null);
    expect(nearestMood([['neutral', 0.3], ['sad', 0.45], ['scared', 0.445]])).toBe(null);
    expect(nearestMood([['neutral', 0.5], ['sad', 0.2]])).toBe(null);
    expect(nearestMood([])).toBe(null);
  });
});

describe('appearance words from a model’s answer', () => {
  it('one clean line of tags', () => {
    expect(cleanAppearance('Here are the tags:\n1girl, silver_hair, long braid, "green eyes", silver hair.')).toBe('1girl, silver hair, long braid, green eyes');
    expect(cleanAppearance('- 1boy\n- short black hair\n- tall')).toBe('1boy, short black hair, tall');
    expect(cleanAppearance('Appearance: 1girl, red hair, freckles')).toBe('1girl, red hair, freckles');
    expect(cleanAppearance('NOTHING.')).toBe('');
    expect(cleanAppearance('')).toBe('');
    expect(cleanAppearance(Array.from({ length: 90 }, (_, i) => `tag number ${i}`).join(', ')).length).toBeLessThanOrEqual(600);
  });
});
