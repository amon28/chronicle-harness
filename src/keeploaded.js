// How long a text model stays in memory after you left the app (KeepLoaded.java, both text engines): while memory is
// fine, for up to 10 minutes. Android's side decides and remembers what is chosen here; it is told at each start and at
// each change. "Keep a model loaded after its reply" goes with it: the page's own timer stands still in the background.
import { Capacitor, registerPlugin } from '@capacitor/core';
import { speedSwitch } from './speedswitch.js';

const plugin = () => globalThis.__ocmLlama || (Capacitor.isNativePlatform() ? registerPlugin('Llama') : null);
const tell = (o) => Promise.resolve(plugin()?.keepLoaded?.(o)).catch(() => {}); // an app part without it: as before

export const keepInBackground = speedSwitch({
  id: 'keep-in-background',
  group: 'models',
  name: 'Keep a text model loaded for up to 10 minutes after you leave the app',
  hint: 'Only while enough memory is free. When memory runs short while Android has frozen the app, Android may close the app. Off: the model is let go as soon as Android puts the app in the background.',
  change: (on) => tell({ on }),
});
tell({ on: keepInBackground() });

let told = -1;
/** minutes: "Keep a model loaded after its reply", 0 for no limit of its own. */
export function tellKeepFor(minutes) {
  if (minutes === told) return;
  told = minutes;
  tell({ minutes });
}
