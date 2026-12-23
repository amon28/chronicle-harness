// The one ModHost of the app (see src/mods.js). Kept apart so the engine and the message box can use it
// without importing the Settings screens.
import { ModHost } from '../mods.js';
import { saveSettings } from '../store.js';
import { hooks, state, toast } from './core.js';

export const modHost = new ModHost({
  getSettings: () => state.settings,
  save: () => saveSettings(state.settings),
  toast: (t) => toast(t, 4000),
  onChange: () => hooks.modsChanged?.(),
  onStatus: () => hooks.modChips?.(),
  app: (manifest, what, args, at) => hooks.modApp(manifest, what, args, at),
  dialog: (manifest, q) => hooks.modDialog(manifest, q),
  onRefresh: (id, name) => hooks.modRefresh?.(id, name),
  onLog: (id) => hooks.modLogged?.(id),
  ask: (prompt, system, manifest) => hooks.modAsk(prompt, system, manifest),
});
