// Expression portraits (decision 414). A character can have a portrait for each of a few moods, drawn from their look
// with the same seed; a reply shows the one that fits it. The mood is read from the reply's own words (what the
// character does and says) – no extra model call. Pure.

import { dressed } from './outfits.js';
import { cueLang, MOOD_CUES, MOOD_NOT, NO_SPACES } from './moodcues.js';

/** The moods a portrait can be drawn for, with what the image model is asked for each. */
export const MOODS = [
  ['neutral', 'calm expression, slight smile'],
  ['happy', 'happy, smiling, bright eyes'],
  ['sad', 'sad expression, teary eyes, downcast'],
  ['angry', 'angry expression, furrowed brows, glaring'],
  ['surprised', 'surprised expression, wide eyes, open mouth'],
  ['embarrassed', 'embarrassed, blushing, looking away'],
  ['scared', 'scared expression, worried, trembling'],
  ['thinking', 'thoughtful expression, hand on chin'],
];
export const MOOD_NAMES = MOODS.map((m) => m[0]);
export const MOOD_EMOJI = { neutral: '🙂', happy: '😄', sad: '😢', angry: '😠', surprised: '😲', embarrassed: '😳', scared: '😨', thinking: '🤔' };
/** The emoji for a mood; a character's own expression gets a mask. */
export const moodEmoji = (m) => MOOD_EMOJI[m] || '🎭';
export const EXPRESSIONS_MAX = 12;

/**
 * A character's own expressions (decision 443), as kept on its look: [{ name, draw, cues }]. name: one lowercase word
 * (letters only – it is part of the portrait's key); draw: what the image model is asked for its portrait; cues: word
 * stems that show it in a reply. A built-in mood's name changes how that mood is drawn and adds cues to it.
 */
export function cleanExpressions(v) {
  if (!Array.isArray(v)) return [];
  const out = [];
  for (const x of v) {
    const name = String(x?.name ?? '')
      .toLowerCase()
      .replace(/[^a-z]/g, '')
      .slice(0, 20);
    if (name.length < 2 || out.some((o) => o.name === name)) continue;
    const draw = String(x?.draw ?? x?.prompt ?? '')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 200);
    const cues = [
      ...new Set(
        (Array.isArray(x?.cues) ? x.cues : String(x?.cues ?? '').split(','))
          .map((c) => String(c).toLowerCase().replace(/\s+/g, ' ').trim().slice(0, 30))
          .filter((c) => c.length >= 2),
      ),
    ].slice(0, 20);
    if (!draw && !cues.length) continue;
    out.push({ name, ...(draw ? { draw } : {}), ...(cues.length ? { cues } : {}) });
    if (out.length >= EXPRESSIONS_MAX) break;
  }
  return out;
}

/** Every mood a character's portraits can show, as [name, what is drawn]: the built-in ones, then its own (decision 443). */
export function moodsOf(look) {
  const own = cleanExpressions(look?.expressions);
  const base = MOODS.map(([m, how]) => [m, own.find((o) => o.name === m)?.draw || how]);
  return [...base, ...own.filter((o) => !MOOD_NAMES.includes(o.name)).map((o) => [o.name, o.draw || o.name.replace(/^./, (c) => c.toUpperCase()) + ' expression'])];
}

// word stems per mood; a match in an action (*…*) counts twice: what a character does shows the mood more than what they say
const CUES = {
  happy: ['smil', 'grin', 'laugh', 'giggl', 'chuckl', 'beam', 'cheer', 'delight', 'happ', 'joy', 'excit', 'glee', 'warmly', 'brighten', 'hum'],
  sad: ['tear', 'cry', 'cries', 'sob', 'sniff', 'frown', 'sad', 'sorrow', 'grief', 'griev', 'mourn', 'downcast', 'heartbr', 'weep', 'wept', 'sigh', 'melanchol'],
  angry: ['glar', 'growl', 'snarl', 'scowl', 'clench', 'furious', 'fury', 'anger', 'angr', 'rage', 'seeth', 'snap', 'hiss', 'shout', 'yell', 'irritat', 'annoy', 'grit'],
  surprised: ['gasp', 'widen', 'startl', 'surpris', 'shock', 'stun', 'blink', 'jaw drop', 'astonish', 'taken aback', 'what?!', 'wait, what'],
  embarrassed: ['blush', 'flush', 'fluster', 'embarrass', 'sheepish', 'stammer', 'stutter', 'looks away', 'look away', 'avert', 'shy', 'fidget', 'red-faced', 'cheeks redden'],
  scared: ['trembl', 'shiver', 'flinch', 'fear', 'afraid', 'scared', 'terrif', 'panic', 'cower', 'shak', 'whimper', 'frighten', 'nervous', 'anxious', 'dread'],
  thinking: ['ponder', 'think', 'thought', 'consider', 'musing', 'muse', 'tilt', 'hmm', 'wonder', 'contemplat', 'curious', 'puzzl', 'frown in thought', 'tap her chin', 'tap his chin', 'taps her chin', 'taps his chin'],
};
// words that start like a cue but are not one (decision 506: "human" read as humming – happy; "shakes hands" and
// "shakes her head" as shaking with fear), and a cue word that mostly means something else
const NOT_CUE = /^(?:human\w*|humble?\w*|humbl\w*|humid\w*|humor\w*|humour\w*|humili\w*|humdrum|crystal\w*|crypt\w*|saddle\w*|sober\w*|stunning\w*|snapshot\w*)$/;
const NOT_AFTER = { shak: /^\w*\s+(?:[\w']+\s+){0,2}(?:hands?|heads?|off|out|it)\b/ };
const NEGATED = /\b(?:not|no|never|without|doesn't|does not|didn't|did not|isn't|wasn't|stops?|stopped|holds? back|holding back)\s+(?:\w+\s+){0,2}$/i;

/**
 * The mood a reply shows → one of MOOD_NAMES, or one of the character's own expressions (decision 443). Looks at the last part of the reply most (where the character ends up),
 * counts actions twice, and skips a cue right after "not"/"without". Nothing clear → 'neutral'.
 */
export const guessMood = (text, expressions = []) => moodClue(text, expressions).mood;
/** The same, with whether the reply's words said so: { mood, sure } – not sure: 'neutral' for want of a word (decision 613). */
export function moodClue(text, expressions = []) {
  const t = String(text || '')
    .replace(/<choices>[\s\S]*?<\/choices>/gi, ' ')
    .replace(/!\[[^\]]*\]\([^)]*\)/g, ' ')
    .slice(-2400)
    .toLowerCase();
  if (!t.trim()) return { mood: 'neutral', sure: false };
  // decision 613: a reply in another language is read with that language's words – English beginnings found the wrong ones
  // in it. Any language keeps the character's own cues
  const lang = cueLang(t);
  const en = lang === 'en';
  const anywhere = NO_SPACES.has(lang);
  const letter = en ? /[a-z]/ : /\p{L}/u;
  const not = en ? NEGATED : MOOD_NOT[lang];
  const actions = [];
  t.replace(/\*([^*\n]{2,400})\*/g, (_m, a, at) => actions.push([at, at + a.length + 2]));
  const inAction = (i) => actions.some(([a, b]) => i >= a && i < b);
  const score = {};
  const last = {};
  // a character's own expressions (decision 443): their cues, also added to a built-in mood of that name
  const cues = { ...(en ? CUES : MOOD_CUES[lang]) };
  for (const o of cleanExpressions(expressions)) if (o.cues) cues[o.name] = [...(cues[o.name] || []), ...o.cues];
  for (const [mood, stems] of Object.entries(cues)) {
    for (const s of stems) {
      let i = -1;
      while ((i = t.indexOf(s, i + 1)) >= 0) {
        // a stem starts a word ("smil" in "smiles", not in "resmiled"); phrases are taken as they are
        if (!anywhere && letter.test(t[i - 1] || '') && !s.includes(' ')) continue;
        if (en && !s.includes(' ')) {
          const word = t.slice(i).match(/^[a-z']+/)?.[0] || '';
          if (NOT_CUE.test(word) && word !== s) continue;
          if (NOT_AFTER[s]?.test(t.slice(i))) continue;
        }
        if (not?.test(t.slice(Math.max(0, i - 40), i))) continue;
        // later in the reply weighs more: the mood the character ends up in
        const w = (inAction(i) ? 2 : 1) * (1 + i / t.length);
        score[mood] = (score[mood] || 0) + w;
        last[mood] = Math.max(last[mood] ?? -1, i);
      }
    }
  }
  let best = 'neutral';
  let top = 1.99; // one cue in an action is enough; in speech it takes two
  for (const m of Object.keys(score)) if (score[m] > top || (score[m] === top && best !== 'neutral' && last[m] > last[best])) [best, top] = [m, score[m]];
  return { mood: best, sure: top > 1.99 };
}

// ---------- by meaning (decision 613): for a reply none of the words above are in, with smart memory on ----------
const ANCHORS = {
  neutral: 'They are calm and speak normally, without any strong feeling.',
  happy: 'They smile and laugh, happy and full of joy.',
  sad: 'They cry and are deeply sad and hurt.',
  angry: 'They are furious, glaring and shouting in anger.',
  surprised: 'They gasp in shock, completely surprised.',
  embarrassed: 'They blush and look away, shy and embarrassed.',
  scared: 'They tremble with fear, frightened and anxious.',
  thinking: 'They think it over, puzzled and lost in thought.',
};
/** One sentence for each mood that has a portrait (and for calm): [[mood, sentence]] */
export const moodAnchors = (drawn, expressions = []) => moodsOf({ expressions }).filter(([m]) => m === 'neutral' || drawn.includes(m)).map(([m, how]) => [m, ANCHORS[m] || `They show this: ${m} – ${how}.`]);
/** What of a reply shows how someone feels: its last *actions*, else its end. '' when there is too little to tell. */
export function moodText(text) {
  const t = String(text || '').replace(/<(choices|stage)>[\s\S]*?(<\/\1>|$)/gi, ' ').replace(/!\[[^\]]*\]\([^)]*\)/g, ' ').trim();
  const acts = [...t.matchAll(/(?<!\*)\*([^*\n]{4,400})\*(?!\*)/g)].map((m) => m[1]).join(' ');
  const s = (acts.length >= 20 ? acts : t).replace(/\s+/g, ' ').trim().slice(-400);
  return (s.match(/\p{L}/gu) || []).length >= 8 ? s : '';
}
/** The mood nearest in meaning (sims: [[mood, 0…1]]), only when it stands clear of calm and of the next one; else null. */
export function nearestMood(sims) {
  const by = [...sims].sort((a, b) => b[1] - a[1]);
  const calm = sims.find(([m]) => m === 'neutral')?.[1] ?? 0;
  const [best, next] = by;
  return best && best[0] !== 'neutral' && best[1] - calm >= 0.04 && (!next || best[1] - next[1] >= 0.01) ? best[0] : null;
}

/** What the image model is asked for a mood's portrait, from the character's look. → { prompt, negative } */
export function moodPrompt(look, mood) {
  const all = moodsOf(look);
  const how = (all.find((m) => m[0] === mood) || all[0])[1];
  return {
    prompt: [look?.style, dressed(look), 'upper body portrait, looking at viewer', how, 'simple background'].filter(Boolean).join(', '),
    negative: ['blurry, text, watermark, extra fingers, deformed', look?.negative].filter(Boolean).join(', '),
  };
}

/** Where a portrait is kept: with the character art (and backed up with it). */
export const portraitKey = (personaId, mood) => `${personaId}.mood.${mood}`;
/** An art key back to { personaId, mood }, or null for a character's own art. */
export function portraitOf(key) {
  const m = /^(.+)\.mood\.([a-z]+)$/.exec(String(key || ''));
  return m ? { personaId: m[1], mood: m[2] } : null; // a character's own expression too (decision 443)
}

/** The portrait a reply shows: its mood when drawn, else the neutral one, else none. drawn: the moods drawn. */
export function portraitMood(text, drawn = [], expressions = []) {
  if (!drawn?.length) return null;
  const m = guessMood(text, expressions);
  return drawn.includes(m) ? m : drawn.includes('neutral') ? 'neutral' : null;
}
