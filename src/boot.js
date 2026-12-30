// The stylesheet is imported here (the entry), so it is linked in the page <head> and applies before anything
// is shown – if it only came with the lazily loaded app, the unstyled page would flash while that loads.
import './style.css';
import './closed-sheets.css';
import './closed-sheets.js'; // its off switch, before anything else runs
// Load settings from IndexedDB before the app module runs (the app reads them synchronously).
import { initSettings } from './store.js';

/** The database was thrown away, and the second copy comes back (decision 758): with 400 chats that is seconds, and the page is empty until then. */
let line = null;
const bringing = (n, of) => {
  if (!line) {
    line = document.createElement('div');
    line.className = 'bringing';
    document.body.append(line);
  }
  line.textContent = of ? `Bringing your chats back… ${n} of ${of}` : 'Looking for your chats…'; // (0: Android takes its time)
};
initSettings(bringing)
  .finally(() => line?.remove())
  .catch(() => {})
  .then(() => import('./main.js'))
  // adb shell am start … --es selftest 1 leaves a one-shot flag: run the bridge self-test once
  .then(() => import('./selftest.js'))
  .then(async (t) => {
    if (!(await t.selfTestRequested())) return;
    const only = globalThis.__ocmSelfTestOnly; // --es only "build:": just those agent scenarios
    if (!only) await t.runBridgeSelfTest();
    await t.runAgentSelfTest(); // scripted agent jobs through the real tools (src/agentsim.js)
    if (!only) await t.runPerfSelfTest(); // every tool, speed, smoothness (src/perfsim.js)
    else await t.selfTestLine?.('perf done', 'skipped (only ' + only + ')');
  })
  .catch(() => {});
