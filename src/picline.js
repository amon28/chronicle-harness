// The phone's image engine makes one picture at a time. A chat's picture (a tag in a reply, make_image, a portrait) waits
// here for its turn, in the order asked, where it failed at once before when another one was being made.

/**
 * busy(): whether the engine works for someone else now (the Image Studio, a model being converted).
 * → take() waits and works, next() is called when the engine was let go, stop() drops all of them, left() says whether
 * one has its turn or waits, turn() whether one has it.
 */
export function pictureLine(busy) {
  const waiting = []; // { go, abort }
  let turn = null; // the AbortController of the one that has the engine
  const next = () => {
    if (turn || !waiting.length || busy()) return;
    const job = waiting.shift();
    turn = job.abort;
    job.go();
  };
  return {
    next,
    turn: () => !!turn,
    // a stopped one only winds down: nothing is to be kept going for it
    left: () => waiting.length > 0 || (!!turn && !turn.signal.aborted),
    stop: () => [...waiting.map((j) => j.abort), turn].forEach((a) => a?.abort()),
    /** work(signal) at its turn → what it gives. signal: the caller's own Stop, which ends the wait too. onWait(): it has to wait. first: before all that wait. */
    async take(work, { signal = null, onWait = () => {}, first = false } = {}) {
      if (signal?.aborted) throw new Error('cancelled');
      const abort = new AbortController();
      const stop = () => abort.abort();
      signal?.addEventListener?.('abort', stop);
      try {
        await new Promise((go, no) => {
          const job = { go, abort };
          abort.signal.addEventListener('abort', () => {
            const i = waiting.indexOf(job);
            if (i >= 0) waiting.splice(i, 1);
            no(new Error('cancelled')); // (nothing happens when it had its turn: work() gets the signal)
          });
          if (first) waiting.unshift(job);
          else waiting.push(job);
          next();
          if (turn !== abort) onWait();
        });
        return await work(abort.signal);
      } finally {
        signal?.removeEventListener?.('abort', stop);
        if (turn === abort) turn = null;
        next();
      }
    },
  };
}
