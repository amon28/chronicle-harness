// The one ModHost of the app (see src/mods.js). Kept apart so the engine and the message box can use it
// without importing the Settings screens.
import { ModHost } from '../mods.js';
import { saveSettings } from '../store.js';
import { hooks, state, toast } from './core.js';

/** Which mod's code was running when the app stopped answering: kept apart from the settings, written at once (decision 650). */
function startMarks() {
  const KEY = 'ocm.modRuns';
  const read = () => {
    try {
      return JSON.parse(localStorage.getItem(KEY) || '{}') || {};
    } catch {
      return {};
    }
  };
  const write = (m) => {
    try {
      if (Object.values(m).some((l) => l.length)) localStorage.setItem(KEY, JSON.stringify(m));
      else localStorage.removeItem(KEY);
    } catch {
      /* no storage: no memory of it */
    }
  };
  let now = { start: [], call: [] };
  const left = read();
  write({});
  // an app that can still say it goes to the background is not frozen: Android may stop it there
  document.addEventListener('visibilitychange', () => document.hidden && (now = { start: [], call: [] }) && write(now));
  return {
    take: () => left,
    add: (kind, id) => {
      if (document.hidden || now[kind].includes(id)) return;
      now[kind].push(id);
      write(now);
    },
    drop: (kind, id) => {
      if (!now[kind].includes(id)) return;
      now[kind] = now[kind].filter((x) => x !== id);
      write(now);
    },
  };
}

export const modHost = new ModHost({
  marks: startMarks(),
  getSettings: () => state.settings,
  save: () => saveSettings(state.settings),
  toast: (t) => toast(t, 4000),
  onChange: () => hooks.modsChanged?.(),
  onStatus: () => hooks.modChips?.(),
  app: (manifest, what, args, at, own) => hooks.modApp(manifest, what, args, at, own),
  dialog: (manifest, q) => hooks.modDialog(manifest, q),
  onRefresh: (id, name) => hooks.modRefresh?.(id, name),
  onLog: (id) => hooks.modLogged?.(id),
  ask: (prompt, system, manifest) => hooks.modAsk(prompt, system, manifest),
});
