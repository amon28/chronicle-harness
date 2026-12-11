// When you last pressed a key in the app: work that runs on the screen's thread (a folder save, an automatic backup)
// waits while you type (decisions 244, 405).
let lastKey = -1e9;
if (typeof addEventListener === 'function') for (const ev of ['keydown', 'input']) addEventListener(ev, () => (lastKey = Date.now()), { capture: true, passive: true });

/** ms since the last key. */
export const sinceKey = () => Date.now() - lastKey;

/** Waits until no key was pressed for `quiet` ms – at most `max` ms, so the work still ends during long typing. */
export async function typingPause({ quiet = 1500, max = 30000 } = {}) {
  const t0 = Date.now();
  while (sinceKey() < quiet && Date.now() - t0 < max) await new Promise((r) => setTimeout(r, 300));
}
