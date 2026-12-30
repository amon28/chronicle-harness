// The switch for a new prompt in Anima Turbo on a phone that does not keep the prompt reader loaded (LocalDreamPlugin.java,
// anima/pipeline.cpp): one of the drawing model's four pieces is let go for the reader and opened again, instead of all
// four and the decoder. Java keeps it until the app ends, so it is told at each start and at each change; a change counts
// from the next picture. Off at first: whether the reader fits beside three pieces is not yet tried on a phone.
import { Capacitor, registerPlugin } from '@capacitor/core';
import { speedSwitch } from './speedswitch.js';

const plugin = () => globalThis.__ocmLocalDream || (Capacitor.isNativePlatform() ? registerPlugin('LocalDream') : null);
const tell = (on) => Promise.resolve(plugin()?.swapOnePiece?.({ on })).catch(() => {}); // an app part without it: as before

export const swapOnePiece = speedSwitch({ id: 'swap-one-piece', group: 'models', name: 'Anima Turbo: load one piece again for a new prompt, not the whole model', on: false, change: tell });

tell(swapOnePiece());
