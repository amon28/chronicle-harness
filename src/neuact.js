// How the words want to be said (decision 658): NeuTTS has no switch for a feeling, but it can speak slower, livelier, with
// longer pauses – and in the manner of another recording of the same person. What a sentence says and how it ends tells
// which. Pure.
import { moodClue } from './rpmoods.js';

/** The manners a voice can be recorded in, and which one fits a mood of rpmoods.js. */
export const MANNERS = [['lively', 'Lively'], ['calm', 'Calm'], ['sad', 'Sad'], ['angry', 'Angry'], ['soft', 'Soft, close to a whisper']];
const MANNER = { happy: 'lively', surprised: 'lively', excited: 'lively', neutral: 'calm', thinking: 'calm', sad: 'sad', angry: 'angry', scared: 'soft', embarrassed: 'soft', asking: 'calm', trailing: 'calm', calm: 'calm', soft: 'soft' };

// factors on top of what is set for the voice; small ones: it should sound meant, not acted
const HOW = {
  happy: { live: 1.25, pace: 1.04 },
  surprised: { live: 1.35, pace: 1.04 },
  excited: { live: 1.3, pace: 1.04 },
  angry: { live: 1.25, pace: 1.06 },
  sad: { live: 0.9, pace: 0.9, pauses: 1.25 },
  scared: { live: 1.15, pace: 1.06 },
  embarrassed: { pace: 0.96, pauses: 1.15 },
  thinking: { pace: 0.94, pauses: 1.25 },
  asking: { live: 1.15 },
  trailing: { live: 0.9, pace: 0.92, pauses: 1.3 },
  // only asked for by name, in the Voice Studio (decision 664)
  calm: { live: 0.85, pace: 0.96 },
  soft: { live: 0.85, pace: 0.94, pauses: 1.1 },
};
/** What a manner asked for by name does → { manner, how } */
export const wayOf = (way) => ({ manner: MANNER[way] || '', how: HOW[way] || {} });
/** The same more or less strongly: 1 as it is, 2 twice as much. */
export const stronger = (how, strong = 1) => Object.fromEntries(Object.entries(how).map(([k, v]) => [k, v ** strong]));
const cut = (text) => String(text || '').match(/[^\n]*?[.!?…]["'”’»)\]]*(?=\s)\s*|[^\n]*?[。！？]+[”’」』]*|[^\n]+\n*|\n+/g) || [];
// "Mr. Smith", "J. Smith", "5 p.m. on Monday": no sentence ends there
const TITLE = /(^|[\s("“‘'«])(Mr|Mrs|Ms|Dr|Prof|St|Mt|Hr|Fr|Sr|Sra|Mme|Dott|(?!I)\p{Lu})\.[^\S\n]+$/u;
const SHORT = /(^|[\s("“‘'«])(etc|vs|approx|ca|bzw|usw|(\p{L}\.)+\p{L})\.[^\S\n]+$/iu;
/** Sentences as they stand: joined again they are the text. */
export function sentences(text) {
  const out = [];
  for (const s of cut(text)) {
    const was = out.at(-1);
    if (was && (TITLE.test(was) || (SHORT.test(was) && /^\p{Ll}/u.test(s)))) out[out.length - 1] += s;
    else out.push(s);
  }
  return out;
}

/** One sentence → [what is felt, how it ends] */
function read(s, mood, expressions) {
  const own = moodClue(s.replace(/\^/g, ''), expressions);
  // " … " with a space before it is what the app puts between two bits of dialogue: nobody trails off
  const end = s.trim().replace(/\s+…$/, '').replace(/["'”’»)\]」』*]+$/, '');
  const feel = own.sure ? own.mood : mood || 'neutral';
  // "No!" of someone angry stays angry: the ending counts where nothing is known about the mood
  if (/[!！][?？!！]*$/.test(end)) return feel === 'neutral' ? 'excited' : feel;
  if (/(…|\.\.\.)$/.test(end)) return feel === 'neutral' ? 'trailing' : feel;
  if (/[?？]$/.test(end)) return feel === 'neutral' ? 'asking' : feel;
  return feel;
}
/** Too little to be a stretch of its own: said together with what is next to it. A Chinese or Korean character is a syllable. */
const short = (s) => s.trim().length + 2 * (s.match(/[\p{Script=Han}\p{Script=Hangul}]/gu) || []).length < 25;

/**
 * The text in stretches that are said one way. mood: what the whole reply shows, when it is known.
 * → [{ text, manner: one of MANNERS or '', how: { live?, pace?, pauses? } }]
 */
export function delivery(text, { mood = '', expressions = [] } = {}) {
  const out = [];
  for (const s of sentences(text)) {
    const way = read(s, mood, expressions);
    const prev = out.at(-1);
    if (prev && (prev.way === way || !s.trim() || short(prev.text) || short(s))) {
      // the longer one leads, but a question takes on the feeling of what stands before it
      if (short(prev.text) && !short(s) && !(way === 'asking' && prev.way !== 'neutral')) prev.way = way;
      prev.text += s;
    } else out.push({ text: s, way });
  }
  return out.filter((p) => p.text.trim()).map((p) => ({ text: p.text.trim(), manner: MANNER[p.way] || '', how: HOW[p.way] || {} }));
}
