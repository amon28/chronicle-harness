// The open ✎ edits of a memory list (This chat, and the Memory sheet).
import { guardForm } from './chatlist.js';
import { $, state } from './core.js';

/**
 * A list is drawn again on every pin, delete or newly learned fact: what an open edit holds is kept by the memory's id
 * and put back, and closing the sheet (or Back) asks before it is thrown away.
 */
export function memEdits(sheet) {
  const drafts = new Map(); // memory id → the values of its fields, or null: opened, nothing changed
  $(sheet).addEventListener('sheet-close', () => drafts.clear());
  return {
    has: (m) => drafts.has(m.id),
    /** box: just built, its fields hold what is stored. */
    open(m, box, fields) {
      box.dataset.guard = '';
      guardForm(box, { settle: false }); // before what you typed is put back
      const stored = fields.map((f) => f.value);
      const note = () => {
        const now = fields.map((f) => f.value);
        drafts.set(m.id, now.some((v, i) => v !== stored[i]) ? now : null); // (else a text the assistant wrote meanwhile would be undone)
      };
      drafts.get(m.id)?.forEach((v, i) => (fields[i].value = v));
      note();
      box.addEventListener('discard', () => drafts.delete(m.id));
      for (const f of fields) f.addEventListener('input', note);
    },
    close: (m) => drafts.delete(m.id),
    /** The memory to write your words to: as it is in the list now, or put back when it was forgotten meanwhile. */
    stored(m) {
      const now = state.settings.memories.find((x) => x.id === m.id);
      if (!now) state.settings.memories.push(m);
      return now || m;
    },
    /** Are you in one now? The list then waits: drawing it would close the keyboard. */
    typing: () => !!document.activeElement?.closest(`${sheet} .mem-item [data-guard]`),
  };
}
