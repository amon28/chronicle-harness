// The app's browser tool as one script for the emulator's small page (decision 772).
export default {
  root: new URL('../..', import.meta.url).pathname,
  publicDir: false,
  build: { target: 'chrome83', outDir: 'dist', emptyOutDir: false, lib: { entry: 'scripts/kbtest/tool.js', name: 'kbtool', formats: ['iife'], fileName: () => 'tool.js' }, rolldownOptions: { output: { codeSplitting: false } } },
};
