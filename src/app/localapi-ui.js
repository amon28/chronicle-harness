// The phone's own models for programs in the app's Linux (decision 620): the switch in On-device models › Text, the key,
// what runs now. What a request may say is in ../localapi.js; the port on 127.0.0.1 is LocalApiPlugin.java's.
import { Capacitor, registerPlugin } from '@capacitor/core';
import { $, copyText, hooks, state, toast } from './core.js';
import { confirmSheet } from './choose.js';
import { saveSettings } from '../store.js';
import { logError } from '../errorlog.js';
import { ownVarLines, setOwnVars } from '../agentkeys.js';
import { killShell, runShell } from '../shell.js';
import { textModelById, tuned } from '../ondevice.js';
import { loadedLocal, localBusy, localModels, setGiveWay, streamLocal } from '../localllm.js';
import { API_NOTE, API_PORT, apiBase, apiModels, apiVars, createLocalApi, newApiKey, tryIt } from '../localapi.js';

const Api = globalThis.__ocmLocalApi || (Capacitor.isNativePlatform() ? registerPlugin('LocalApi') : null);
const cfg = () => (state.settings.localApi ||= { on: false, env: false });
const saved = () => state.settings.localApi || {}; // looked at without making the entry
let port = 0; // the port that is open now; 0: none
let problem = '';
let shown = false; // the key is on the screen
let ticking = null;

const models = () => localModels(state.settings.ondevice?.installed || {}, state.settings.ondevice);
const api = createLocalApi({
  models,
  loaded: () => loadedLocal()?.id || '',
  engine: (id) => {
    const m = textModelById(id);
    return m ? tuned(m) : null;
  },
  appBusy: localBusy,
  run: streamLocal,
  reply: (rid, part) => Api.send({ rid, ...part }).catch(() => {}),
  changed: () => {
    const on = !!api.now();
    hooks.localWork?.('api', on ? 1 : 0); // Android keeps the app awake while it writes, and the notification says what
    const last = api.stats.last;
    if (!on && last && !last.ok && ['model_error', 'out_of_memory'].includes(last.code)) logError('app', `A phone model asked by a program in Linux: ${last.why}`);
    clearInterval(ticking);
    ticking = on ? setInterval(paint, 1000) : null;
    paint();
  },
});
hooks.localApiNow = () => api.now();
hooks.stopLocalApi = () => api.stop();
// a chat, a title, a picture: whatever the app itself wants a phone model or its memory for goes first
setGiveWay(() => api.stop(true));

const vars = () => setOwnVars(apiVars(saved(), state.settings.localApiKey, port), API_NOTE);

async function openPort() {
  problem = '';
  state.settings.localApiKey ||= newApiKey();
  try {
    port = (await Api.serve({ port: API_PORT, key: state.settings.localApiKey })).port;
  } catch (e) {
    port = 0;
    problem = e?.message || String(e);
    logError('app', `The port for programs in Linux did not open: ${problem}`);
  }
  if (!saved().on && port) return closePort(); // switched off while it opened
  vars();
  paint();
}
async function closePort() {
  port = 0;
  vars();
  api.stop();
  await Api.unserve().catch(() => {});
  paint();
}

const hm = (t) => new Date(t).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
function statusText() {
  if (problem) return `It did not start: ${problem}. Switch it off and on to try again.`;
  if (!port) return 'Starting…';
  if (!models().length) return 'On, but there is no text model on this phone yet: download one below.';
  const n = api.now();
  if (n) return `${n.model} is answering a program (${n.words ? `${n.words.toLocaleString('en-US')} characters so far` : 'reading what it was sent'}).`;
  const { asked, last } = api.stats;
  if (!last) return 'On. No program has asked yet.';
  return `On. ${asked} request${asked === 1 ? '' : 's'} since the app started; the last at ${hm(last.at)}, ${last.ok ? `${last.tokens} tokens from ${last.model}` : `not answered: ${last.why}`}`;
}
function paint() {
  if (!Api) return;
  const c = saved();
  $('#od-api-sum').textContent = !c.on ? '· off' : problem ? '· did not start' : api.now() ? '· working' : '· on';
  if (!$('#models-sheet')?.classList.contains('open')) return;
  $('#od-api-on').checked = !!c.on;
  $('#od-api-env').checked = !!c.env;
  $('#od-api-box').hidden = !c.on;
  if (!c.on) return;
  $('#od-api-status').textContent = statusText();
  $('#od-api-stop').hidden = !api.now();
  $('#od-api-url').textContent = apiBase(port || API_PORT);
  const key = state.settings.localApiKey || '';
  $('#od-api-key').textContent = shown ? key : `${key.slice(0, 6)}…`;
  $('#od-api-show').textContent = shown ? 'Hide' : 'Show';
}

/**
 * For a terminal you open: a file of the two lines, read and deleted by its shell before the first prompt – they are in
 * no program's arguments. → the terminal's command, or '' when it is not ticked
 */
hooks.terminalVars = async () => {
  const lines = ownVarLines();
  if (!lines.length) return '';
  const f = '/tmp/.ocm-model-vars.sh';
  await runShell(`(umask 077; rm -f '${f}'; cat > '${f}' <<'OCM_END'\n${lines.join('\n')}\nOCM_END\n)`, { id: 'terminal-vars', timeoutMs: 15000 });
  killShell('terminal-vars')?.catch?.(() => {}); // it was only for this
  return `sh -c "[ -r ${f} ] && . ${f}; rm -f ${f}; command -v bash >/dev/null 2>&1 && exec bash -l || exec sh -l"`;
};

if (Api) {
  $('#od-api').hidden = false;
  Api.addListener('apiRequest', (e) => {
    if (saved().on) api.handle(e);
  });
  Api.addListener('apiGone', (e) => api.gone(e?.rid));
  Api.addListener('apiClosed', () => saved().on && openPort()); // Android took the port away: opened again, or said why not
  $('#od-api-on').addEventListener('change', (e) => {
    cfg().on = e.target.checked;
    if (cfg().on) state.settings.localApiKey ||= newApiKey();
    saveSettings(state.settings);
    if (cfg().on) openPort();
    else closePort();
    paint();
  });
  $('#od-api-env').addEventListener('change', (e) => {
    cfg().env = e.target.checked;
    saveSettings(state.settings);
    vars();
  });
  $('#od-api-stop').onclick = () => api.stop();
  $('#od-api-show').onclick = () => ((shown = !shown), paint());
  $('#od-api-copy-url').onclick = () => copyText(apiBase(port || API_PORT));
  $('#od-api-copy-key').onclick = () => copyText(state.settings.localApiKey || '');
  $('#od-api-try').onclick = () => {
    const list = apiModels(models(), loadedLocal()?.id || '').data;
    if (!list.length) return toast('Download a text model first');
    copyText(tryIt(state.settings.localApiKey || '', port || API_PORT, (list.find((m) => m.loaded) || list[0]).id));
  };
  $('#od-api-new').onclick = async () => {
    if (!(await confirmSheet('Make a new key?', 'Programs that have the old one are refused until you give them the new one.', 'New key', 'Keep'))) return;
    state.settings.localApiKey = newApiKey();
    saveSettings(state.settings);
    api.stop();
    openPort();
  };
  $('#od-api').addEventListener('toggle', paint);
  $('#open-models-2')?.addEventListener('click', () => setTimeout(paint, 0));
  new MutationObserver(() => {
    if (!$('#models-sheet').classList.contains('open')) shown = false; // the key is not left on the screen
    paint();
  }).observe($('#models-sheet'), { attributes: true, attributeFilter: ['class'] });
  vars();
  // a port left open by the screen before a reload is closed; the switch opens it again
  if (saved().on) openPort();
  else Api.unserve().catch(() => {});
  paint();
}
