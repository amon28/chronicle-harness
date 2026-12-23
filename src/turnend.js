// When is someone done talking? The phone's recogniser ends a turn at silence; with a TV, a fan or a street behind you
// there is none, and conversation mode listened for ever (decision 587). Here the words decide, and how loud they were:
// - words came, and none new for `pause` ms: done, whatever the noise;
// - words keep coming but the sound has long been far below your voice: someone else, further away. Done;
// - only noise and no words at all, or a very long turn: ended too.
export function turnEnd({ pause = 1800, now = () => Date.now(), noWords = 15000, longest = 120000 } = {}) {
  const t0 = now();
  let text = '';
  let at = 0; // when the words last changed
  let voice = 0; // how loud you are: the loudest moments while words came
  let loud = 0; // when it was last about that loud
  let levels = 0;
  let recent = 0; // the loudest since the last words came: noise before you spoke is not your voice
  let said = 0;
  return {
    words(t) {
      const s = String(t || '').trim();
      if (!s || s === text) return;
      text = s;
      at = now();
      said = Math.max(said, recent);
      recent = 0;
    },
    level(x) {
      levels++;
      recent = Math.max(recent, x);
      if (x >= voice) voice = x;
      if (x >= voice * 0.5) loud = now();
    },
    /** How loud the words were, 0 to 1; null when the phone does not say (decision 618). */
    loudness: () => (levels > 10 && text ? said : null),
    over() {
      const t = now();
      if (t - t0 > longest) return true;
      if (!text) return t - t0 > noWords;
      if (t - at >= pause) return true;
      return levels > 10 && voice > 0.35 && t - loud >= pause * 1.5;
    },
  };
}
