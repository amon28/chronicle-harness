// The switch for Gemma 4's per-layer table on the GPU or the NPU (LlamaPlugin.java, llama_engine.cpp): read from the
// model's file as needed, instead of copied into memory (1.8 GB for an E2B, 2.2 GB for an E4B). Java keeps it until the
// app ends, so it is told at each start and at each change; a change counts from the model's next load. On at first since
// the owner's phone showed it (an E2B, 26 December 2026): 1.9 GB more free, as fast, and right after other apps were used.
import { Capacitor, registerPlugin } from '@capacitor/core';
import { speedSwitch } from './speedswitch.js';

const plugin = () => globalThis.__ocmLlama || (Capacitor.isNativePlatform() ? registerPlugin('Llama') : null);
const tell = (on) => Promise.resolve(plugin()?.lazyTable?.({ on })).catch(() => {}); // an app part without it: as before

export const gemmaTableInFile = speedSwitch({ id: 'gemma-table', group: 'models', name: "Gemma on the GPU or NPU: read its word table from the file (less memory)", change: tell });

tell(gemmaTableInFile());
