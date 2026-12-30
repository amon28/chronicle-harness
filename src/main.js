import './away.js'; // first: what the rest of the app sees as document.hidden
import './pluginguard.js'; // before any call into Java (decision 610)
import { watchIcons, setIconPack } from './icons.js';
import { saveSettings } from './store.js';
import { GLOBAL } from './memory.js';
import './app/core.js';
import { flushLog, logError } from './errorlog.js';
import { flushModelLog } from './modellog.js';
// a crash in the app's own code is logged even when nothing on screen shows it (decision 177)
window.addEventListener('error', (e) => {
  if (e.target && e.target !== window) return; // a picture or script that did not load is not a crash
  logError('app', e.message || 'error', { where: e.filename ? `${String(e.filename).split('/').pop()}:${e.lineno}:${e.colno}` : String(e.error?.stack || '').split('\n')[1]?.trim() || '' });
});
window.addEventListener('unhandledrejection', (e) => {
  const r = e.reason;
  logError('app', 'Unhandled: ' + (r?.message || r || 'rejected promise'), { where: String(r?.stack || '').split('\n')[1]?.trim() || '' });
});
document.addEventListener('visibilitychange', () => document.hidden && (flushLog(), flushModelLog()));

import './app/choose.js';
import './app/lock-ui.js'; // decision 610
import './app/chatlist.js';
import './app/chatmove-ui.js'; // decision 614
import './app/render.js';
import './app/engine.js';
import './app/voicemode.js';
import './app/recipes-ui.js';
import './app/errlog-ui.js';
import './app/perf-ui.js';
import './app/git-ui.js';
import './app/marks-ui.js';
import './app/selectbar.js'; // decision 609
import './app/point-ui.js'; // decision 615
import './app/versions-ui.js';
import './app/needsyou.js';
import './app/suggest-ui.js';
import './app/learn-ui.js';
import './app/packs-ui.js';
import './app/automation.js';
import './app/pty-ui.js';
import './app/acp-ui.js';
import './app/pcfiles-ui.js';
import './app/cable-ui.js';
import './app/claudecode-ui.js';
import './app/voice-settings.js';
import './app/jobs-ui.js';
import './app/github-ui.js';
import './app/keys-ui.js';
import './app/ci-ui.js';
import './app/pulls-ui.js'; // decision 618
import './app/timeline-ui.js';
import './app/rppresets-ui.js';
import './app/composer.js';
import './app/settings.js';
import './app/settings-search.js';
import './app/personas-ui.js';
import './app/extras.js';
import './app/imgzoom.js';
import './app/helpers-ui.js';
import './app/models-ui.js';
import './gemmatable.js'; // a speed switch: Gemma 4's per-layer table on the GPU or NPU
import './swaponepiece.js'; // a speed switch: Anima Turbo opens one piece again for a new prompt
import './app/localapi-ui.js'; // decision 620
import './app/mcpapps-ui.js'; // decision 620
import './app/storage-ui.js';
import './app/room-ui.js'; // decision 759
import './app/adblock-ui.js'; // decision 533
import './app/whopanel.js';
import './app/wsmanager.js';
import './app/skills-ui.js';
import './app/share-ui.js';
import './app/transcribe-ui.js';
import './app/interpreter-ui.js'; // decision 619
import './app/captions-ui.js'; // decision 651
import './app/clone-ui.js'; // decision 656
import './app/voicestudio-ui.js'; // decision 664
import './app/elevenstudio-ui.js'; // decision 665
import './app/plan-ui.js';
import './app/autobackup.js';
import './app/pcbackup-ui.js';
import './app/check-ui.js'; // decision 741
import './app/lostdata.js'; // decision 717
import './app/mods-ui.js';
import './app/modparts-ui.js';
import './app/stages-ui.js'; // decision 572
import './app/translate-ui.js'; // decision 613
import './app/ambient-ui.js'; // decision 613
import './app/appctl-ui.js'; // decision 577
import './app/review-ui.js';
import './app/storymap-ui.js';
import './app/prompttest-ui.js';
import './app/terminal-ui.js';
import './app/rules-ui.js';
import './app/select-ui.js';
import './app/charview.js';
import './app/map-ui.js';
import './app/chart-ui.js'; // decision 616
import './app/flashcards-ui.js';
import './app/council-ui.js';
import './app/reader-ui.js';
import './app/widgets-ui.js';
import './app/recap-ui.js';
import './app/overview-ui.js'; // decision 619
import './app/private-ui.js';
import './app/btw.js';
import './app/codereview-ui.js';
import './app/cutreply-ui.js';
import './app/tries-ui.js'; // decision 615
import './app/info.js';
import { loadConvs, newChat, refreshUsage, setMode } from './app/chatlist.js';
import { refreshModels, updateModelUI } from './app/composer.js';
import { hasUsableModel } from './models.js';
import { appMode, chatPersona, hooks, pref, setAppMode, state } from './app/core.js';
import { trackSites } from './perf.js';
import { updateShortcuts, updateToolsChip } from './app/extras.js';
import { updateHeader } from './app/render.js';
import { openSettings } from './app/settings.js';

// ---------- boot ----------
(async () => {
  setAppMode(pref('mode') === 'rp' ? 'rp' : 'chat');
  await loadConvs();
  setMode(appMode, { fresh: false });
  updateShortcuts();
  // older memories had no scope: ones you added become global, learned ones go to the persona of their chat
  let migrated = false;
  for (const m of state.settings.memories) {
    if (m.scope) continue;
    const conv = m.source !== 'manual' && state.convs.find((c) => c.id === m.source);
    m.scope = conv ? chatPersona(conv).id : GLOBAL;
    migrated = true;
  }
  // decision 199: agent chats compact "Structured + short summary" by default (roleplays keep the model summary) –
  // once, for a setting that was still on the old default
  const pr = (state.settings.prefs ||= {});
  if (!pr.compactStyleV) {
    if (!pr.compactStyle || pr.compactStyle === 'summary') pr.compactStyle = 'both';
    pr.compactStyleV = 1;
    migrated = true;
  }
  if (migrated) saveSettings(state.settings);
  newChat({ own: true });
  updateHeader();
  updateToolsChip();
  updateModelUI();
  const modelsLoaded = refreshModels(true);
  refreshUsage(true);
  // Settings opens by itself only when there is no model to use at all – not for someone on a custom endpoint, the
  // on-device model or Claude Code without an OpenCode Go key (decision 275)
  if (!state.settings.apiKey)
    Promise.resolve(modelsLoaded)
      .catch(() => {})
      .then(() => !hasUsableModel(state.settings, state.models, [...(hooks.ccJobModels?.() || []), ...(hooks.agentChatModels?.() || [])]) && openSettings());
  // before the app says it is ready: a chat opened from a notification must find your kept words
  await Promise.race([hooks.restoreDraft?.(), new Promise((r) => setTimeout(r, 3000))]).catch(() => {});
  hooks.renderQuickBar?.();
  watchIcons(); // icons in place of the interface's emoji (line icons first; another pack redraws them)
  if (pref('iconPack') !== 'line') setIconPack(pref('iconPack'));
  trackSites(pref('perfTrace')); // 🩺 on: timers and database reads note who started them (decision 247)
  hooks.captionsReady?.().catch(() => {}); // the live captions' tile (decision 654)
  document.body.dataset.ready = '1'; // the app is up and listening (the page shell is visible earlier)
  setTimeout(() => hooks.importLeft?.().catch(() => {}), 1500); // a card downloaded just before the app was closed (decision 746)
})();
