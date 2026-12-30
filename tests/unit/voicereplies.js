// Made-up roleplay replies for readsoon.test.js and research/bench/speech-flow/sooner.mjs, and how a voice would read one
// while it is written.
import { speakersOf, voicedParts } from '../../src/speakers.js';

const people = [{ key: 'p:m', names: ['Mira Voss', 'Mira'], g: 'f' }, { key: 'c:1', names: ['Tomas'], g: 'm' }, { key: 'c:2', names: ['Old Ben', 'Ben'], g: 'm' }];
const voiceOf = (who) => ({ voice: who || 'narrator', engine: 'x' });
/** Narration, with everything that is read in another way than it is written. */
export const TOLD = [
  'Mira crossed the room without looking at him.', 'The rain had not stopped since morning.', 'Tomas put the cup down slowly.', 'He looked at Ben...', 'I turned to the window.', 'She turned around:',
  '*She folds her arms and waits.*', '*Mira turns. She does not smile.*', '*He stops. Tomas looks up', 'Was it him? *No.* It was not.', '**Nobody** spoke for a while!', '**The kitchen.** It was cold. ', '**Nobody came. It was late.** She sat down.',
  '_Too late._ She knew.', '_She waits by the door. Nobody comes._', '__Not now. Not here.__', 'snake_case is a word. So is it_all.', '~~Never. Ever.~~ Well.',
  '![Mira](imagine: Mira at a window. Rain outside.)', 'See [the map. Torn.](http://x.y).', 'It is at https://a.b/c.d now. She read it.', '<!-- a note. Not said. -->', '<b>Loud. Very.</b> He shouted.', 'He felt 2 < 3 and 5 > 4. So.',
  'It cost $5 and then $6 more.', 'Then $x = 1. y = 2$ was wrong.', String.raw`So \(a. b\) it is.`, String.raw`\[x. y\] stood there.`, 'See `x = 1`. It works.', '\n```\ncode. more.\n```\n',
  'Dr. Voss had 3.5 minutes left.', '- a letter. A key.', '1. First. Then more.', '# The house', 'Mira: a name, no more. Really.', '> An old line. Quoted.', '\u{1F602} ha. Ha!', 'The so-called "captain" laughed.', 'Too late… Much too late?! Yes.', 'a | b. c | d.',
];
export const SAID = [
  '"You are late," she says.', '"I know," Tomas said, "and I am sorry."', '"Sit down," Mira says quietly.', '"The road was closed."', '“Come,” said Ben. “Now.”', '„Komm her“, sagte Mira.', '« Viens », dit-elle.', '「早く。」', 'Mira: "Go home."',
  '"An open one that never ends. It goes on', 'He whispers. "Stay."', '*She sits.* "Well?"', '"*Quietly.* Go. Now."',
];
/** mulberry32: the same numbers each time, and spread evenly – a weak source once hid a lost letter. */
export function random(seed) {
  return (n) => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) % n;
  };
}
export function madeUp(rnd) {
  const some = (n, f) => Array.from({ length: 1 + rnd(n) }, f);
  return some(5, () => some(7, () => (rnd(3) ? TOLD[rnd(TOLD.length)] : SAID[rnd(SAID.length)])).join(' ')).join(rnd(3) ? '\n\n' : '\n');
}
/**
 * The reply read while it is written, `step` letters at a time; upto(text so far) → how much of it may be read.
 * → { said: the words with their voices, first: how many letters were written when the first words were read }
 */
export function readAsWritten(full, upto, step, opts = {}) {
  let skip = 0;
  let at = 0;
  let first = 0;
  const said = [];
  for (let i = step; ; i += step) {
    const done = i >= full.length;
    const till = done ? full.length : upto(full.slice(0, i));
    if (till > at) {
      at = till;
      const r = voicedParts(speakersOf(full.slice(0, till), { people, self: 'p:m', quotes: true }), voiceOf, { ...opts, skip });
      skip = r.chars;
      if (r.parts.length) first ||= Math.min(i, full.length);
      for (const p of r.parts) {
        const words = p.text.replace(/\s+/g, '');
        if (said.at(-1)?.[0] === p.voice) said.at(-1)[1] += words;
        else said.push([p.voice, words]);
      }
    }
    if (done) return { said: said.map((x) => x.join(': ')), first };
  }
}
