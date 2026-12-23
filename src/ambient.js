// Quiet background sounds for a roleplay's scene (decision 613): rain, wind, fire, the sea, a night with crickets. Made
// in the app out of noise – nothing is downloaded, and no recording is anyone's. Pure: the samples of a loop, and which
// sound a scene's words ask for.

export const AMBIENT = [['rain', 'Rain'], ['wind', 'Wind'], ['fire', 'Fire'], ['sea', 'Sea'], ['night', 'Night with crickets']];

// "she waves", "he fires" and "last night" are not a place: only words that say what is heard around them
const WORDS = {
  rain: /\b(?:rain(?!\s+(?:has\s+|had\s+)?(?:stop|end|let up|cease))(?:s|ing|y|drops?|fall|storms?)?|drizzl\w+|downpour|thunderstorm)\b/gi,
  sea: /\b(?:seas?|ocean|seaside|beach|shore|shoreline|surf|tide|(?:the|crashing|gentle|breaking) waves|waves (?:crash|lap|break|roll)\w*)\b/gi,
  fire: /\b(?:campfire|fireplace|fireside|hearth|bonfire|the (?:crackling )?fire|crackling flames|fire (?:crackles|burns|pops|roars)|torches)\b/gi,
  wind: /\b(?:winds?|windy|breeze|gale|blizzard|snowstorm|sandstorm|gusts?)\b/gi,
  night: /\b(?:crickets|moonlight|moonlit|starlit|starlight|midnight|nightfall|at night|(?:the|cool|quiet|warm|dark|silent) night|night (?:sky|air)|time: night)\b/gi,
};
const NONE = /\b(?:no|without|never|like|from the|fast as the)\s+$/i;
/** The sound that fits a text (the scene sheet, or a reply) → one of AMBIENT's names, or null when it names none. */
export function sceneSound(text) {
  const t = String(text || '');
  let best = null;
  let most = 0;
  for (const [kind] of AMBIENT) {
    const n = [...t.matchAll(WORDS[kind])].filter((m) => !NONE.test(t.slice(Math.max(0, m.index - 14), m.index))).length;
    if (n > most) [best, most] = [kind, n];
  }
  return best;
}

/** A row of random numbers that is the same for the same seed. */
const dice = (seed) => {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
};
/**
 * One loop of a sound: `seconds` long at `rate`, its end running into its start. Everything slow in it (a gust, a wave)
 * comes a whole number of times, so the loop has no seam.
 */
export function ambientLoop(kind, rate = 22050, seconds = 16, seed = 7) {
  const n = Math.floor(rate * seconds);
  const over = Math.floor(rate * 0.5); // what is played on past the end is blended into the start
  const rnd = dice(seed);
  const out = new Float32Array(n + over);
  const k = (hz) => 1 - Math.exp((-2 * Math.PI * hz) / rate); // a one-step filter at this pitch
  const slow = (times, at, phase = 0) => 0.5 + 0.5 * Math.sin((2 * Math.PI * times * at) / n + phase);
  let a = 0;
  let b = 0;
  let c = 0;
  // short sounds on top: a drop, a crackle – loud at once, gone in a few milliseconds
  const ticks = (perSecond, ms, loud) => {
    let v = 0;
    let fade = 0;
    return () => {
      if (rnd() < perSecond / rate) {
        v = loud * (0.2 + 0.8 * rnd() ** 3);
        fade = Math.exp(-1 / ((ms * (0.4 + rnd()) * rate) / 1000));
      }
      v *= fade;
      return v * (rnd() * 2 - 1);
    };
  };
  if (kind === 'rain') {
    const drop = ticks(45, 4, 0.9);
    for (let i = 0; i < out.length; i++) {
      const w = rnd() * 2 - 1;
      a += k(5200) * (w - a);
      b += k(700) * (a - b);
      out[i] = (a - b) * (0.75 + 0.15 * slow(2, i)) + drop() * 0.5;
    }
  } else if (kind === 'wind') {
    for (let i = 0; i < out.length; i++) {
      const gust = 0.55 * slow(2, i) + 0.3 * slow(5, i, 1.3) + 0.15 * slow(9, i, 4);
      a += k(260 + 700 * gust) * (rnd() * 2 - 1 - a);
      b += k(260 + 700 * gust) * (a - b);
      c += k(90) * (b - c);
      out[i] = (b - c) * (0.25 + 1.2 * gust) * 2;
    }
  } else if (kind === 'fire') {
    const crackle = ticks(9, 6, 1.6);
    const pop = ticks(1.2, 18, 1.8);
    for (let i = 0; i < out.length; i++) {
      a += k(240) * (rnd() * 2 - 1 - a);
      b += k(240) * (a - b);
      const x = crackle() + pop();
      c += k(3800) * (x - c);
      out[i] = b * (1.1 + 0.5 * slow(3, i)) + c * 0.7;
    }
  } else if (kind === 'sea') {
    for (let i = 0; i < out.length; i++) {
      // a wave comes in quicker than it runs out
      const wave = slow(2, i) ** 2 * 0.75 + slow(3, i, 2) ** 3 * 0.45;
      a += k(500 + 2200 * wave) * (rnd() * 2 - 1 - a);
      b += k(60) * (a - b);
      out[i] = (a - b) * (0.12 + wave);
    }
  } else if (kind === 'night') {
    // three crickets, each with its own pitch and pause; chirps of a few short pulses
    const crickets = [[4300, 0.5, 0, 0.16], [4650, 0.8, 0.21, 0.09], [3900, 1.6, 0.6, 0.06]];
    for (let i = 0; i < out.length; i++) {
      a += k(420) * (rnd() * 2 - 1 - a);
      b += k(420) * (a - b);
      let x = b * 0.25;
      for (const [hz, every, from, loud] of crickets) {
        const at = ((i % n) / rate + from) % every;
        const pulse = at < 0.16 ? Math.sin((Math.PI * (at % 0.04)) / 0.04) ** 2 : 0;
        if (pulse) x += Math.sin(2 * Math.PI * hz * (i / rate)) * pulse * loud * 0.5;
      }
      out[i] = x;
    }
  } else return new Float32Array(n);
  const loop = out.slice(0, n);
  for (let i = 0; i < over; i++) {
    const f = i / over;
    loop[i] = out[i] * Math.sqrt(f) + out[n + i] * Math.sqrt(1 - f);
  }
  // all of them equally loud, and never harsh
  let sum = 0;
  for (const x of loop) sum += x * x;
  const g = 0.12 / (Math.sqrt(sum / n) || 1);
  for (let i = 0; i < n; i++) loop[i] = Math.tanh(loop[i] * g * 1.2) / 1.2;
  return loop;
}
