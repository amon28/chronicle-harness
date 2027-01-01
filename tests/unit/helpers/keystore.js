// SecureStorePlugin.java and Android's key store, for tests (decision 767): the same steps, call by call. It outlives the page.
// box.can(alias, 'get' | 'set'): 'ok', 'none' (longer than the plugin waits), or 'throws'; box.sets: writes to the file, by name.
export const keyBox = () => ({ last: 0, file: new Map(), aliases: new Set(), made: 0, sets: [], can: () => 'ok', known: new Set(), given: new Set() });
/** The app's process begins anew: what the plugin had in memory is gone. */
export const newProcess = (box) => Object.assign(box, { known: new Set(), given: new Set() });
const FIRST = 'ocm_secrets_v1';
const bad = (code) => Object.assign(new Error('Could not … the saved keys'), { code });
const open = (box, t) => {
  if (!box.aliases.has(t.by) || box.can(t.by, 'get') !== 'ok') throw bad('DECRYPT_FAILED');
  return t.text;
};
export const secureStore = (box) => ({
  async get({ name }) {
    box.known.delete(name);
    for (const old of box.file.get(name + ':kept') || []) box.given.delete(old);
    const now = box.file.get(name);
    if (!now) return { value: null };
    const value = open(box, now);
    box.known.add(name);
    const kept = [];
    for (const old of box.file.get(name + ':kept') || [])
      try {
        kept.push(open(box, old));
        box.given.add(old);
      } catch {
        /* it stays */
      }
    return { value, ...(kept.length && { kept }) };
  },
  async last() {
    return { n: box.last };
  },
  async set({ name, value, merged, into, n = 0 }) {
    box.last = Math.max(box.last, n);
    if (value == null) {
      const lost = [...(box.known.has(name) || !box.file.has(name) ? [] : [box.file.get(name)]), ...(box.file.get(name + ':kept') || []).filter((t) => !box.given.has(t))];
      if (into && lost.length) box.file.set(into + ':kept', [...lost, ...(box.file.get(into + ':kept') || [])]);
      box.sets.push(name);
      box.file.delete(name);
      return void box.file.delete(name + ':kept');
    }
    let by = box.file.get('key') || FIRST;
    const can = box.can(by, 'set');
    if (can === 'throws') throw bad('ENCRYPT_FAILED');
    if (!box.aliases.has(by) || can === 'none') {
      const some = box.file.size;
      if (some) by = `${FIRST}_${++box.made}`;
      if (box.can(by, 'make') === 'throws') throw bad('ENCRYPT_FAILED');
      box.aliases.add(by);
      if (some) box.file.set('key', by);
    }
    box.sets.push(name);
    const old = box.file.get(name);
    const kept = box.file.get(name + ':kept') || [];
    if (!box.known.has(name) && old) box.file.set(name + ':kept', [old, ...kept]);
    else if (merged) {
      const left = kept.filter((t) => !box.given.has(t));
      if (left.length) box.file.set(name + ':kept', left);
      else box.file.delete(name + ':kept');
    }
    box.file.set(name, { by, text: value });
    box.known.add(name);
  },
});
