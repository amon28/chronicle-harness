// Settings › Connections › Keys for agents (decision 597): the list, the form that takes a value (once: it is never shown
// again), and the same form when an agent asks for a missing key. What is done with them: agentkeys.js.
import { $, el, hooks, state, toast } from './core.js';
import { openSheet } from './chatlist.js';
import { saveSettings } from '../store.js';
import { KINDS, cleanHost, keyProblem, setAgentKeys, splitHosts } from '../agentkeys.js';
import { confirmSheet } from './choose.js';
import { syncBridgeKeys } from '../claudecode.js';
import { agyBridge } from '../antigravity.js';
import { codexBridge } from '../codex.js';
import { logError } from '../errorlog.js';

const list = () => state.settings.agentKeys || [];
setAgentKeys(list());
let editing = null; // the key being changed
let asked = null; // an agent's request waiting for the form: resolve(key | null)

function keep(keys) {
  state.settings.agentKeys = keys;
  setAgentKeys(keys);
  saveSettings(state.settings);
  hooks.grantsChanged?.(state.current);
  render();
  // Claude Code, Antigravity and Codex, when they run: with their next command (decision 600)
  return Promise.all([syncBridgeKeys(), agyBridge.syncKeys(), codexBridge.syncKeys()]).catch((e) => logError('claudecode', `The saved variables did not reach the running agent – it has them after a restart: ${e?.message || e}`));
}

const HOW = { bearer: 'Authorization: Bearer', basic: 'user name + password', header: 'header', query: 'in the address as' };
const summary = (k) => (k.kind === 'env' ? `Linux: $${k.name}${k.agents ? ' · Claude Code, Antigravity & Codex' : ''}` : `${k.hosts.join(', ')} · ${k.kind === 'password' ? 'website password' : k.how === 'header' || k.how === 'query' ? `${HOW[k.how]} ${k.header}` : HOW[k.how] || HOW.bearer}`);
function render() {
  const n = list().length;
  $('#open-keys-sum').textContent = n ? `${n} saved – agents use them without seeing them` : 'Passwords and API keys agents can use without seeing them';
  const ul = $('#keys-list');
  ul.innerHTML = '';
  for (const k of list()) {
    const row = el('div', 'key-row');
    const b = el('button', 'menu-item');
    b.append(el('span', null, k.name), el('span', 'dim choose-sub', k.value ? summary(k) : `${summary(k)} · no value – tap to enter it`));
    b.onclick = () => openForm(k);
    const t = el('label', 'toggle');
    const c = el('input');
    c.type = 'checkbox';
    c.checked = k.enabled !== false;
    c.setAttribute('aria-label', `Agents may use ${k.name}`);
    c.onchange = () => keep(list().map((x) => (x.id === k.id ? { ...x, enabled: c.checked } : x)));
    t.append(c, el('span'));
    row.append(b, t);
    ul.append(row);
  }
  if (!n) ul.append(el('p', 'hint', 'Nothing saved yet.'));
}

const val = (id) => $(id).value.trim();
function syncForm() {
  const kind = $('#key-kind').value;
  const how = $('#key-how').value;
  const env = kind === 'env';
  $('#key-host-box').hidden = env;
  $('#key-how-box').hidden = kind !== 'api';
  $('#key-header-box').hidden = kind !== 'api' || !['header', 'query'].includes(how);
  $('#key-header-label').textContent = how === 'query' ? 'Parameter' : 'Header';
  $('#key-header').placeholder = how === 'query' ? 'key' : 'X-Api-Key';
  $('#key-user-box').hidden = !(kind === 'password' || (kind === 'api' && how === 'basic'));
  $('#key-agents-box').hidden = !env;
  $('#key-ask-box').hidden = env;
  $('#key-host-label').textContent = kind === 'password' ? 'Website' : 'Only for this address';
  $('#key-host').placeholder = kind === 'password' ? 'accounts.example.com' : 'api.example.com';
  $('#key-name').placeholder = env ? 'MY_API_KEY' : 'weather-api';
  $('#key-about').textContent = env
    ? 'Programs in Linux need the value itself, so any program or agent there can read it. The app only hides it in what commands print. Use a key you can revoke, with few rights.'
    : kind === 'password'
      ? 'The app types it into the password field, only on this site. The agent never sees it, but it is signed in afterwards.'
      : 'The app adds it to requests to this address only. The agent never sees it, but can do there what the key allows.';
}
function openForm(k = null, spec = null) {
  editing = k;
  const s = k || spec || {};
  $('#key-title').textContent = k ? 'Change key' : 'New key';
  $('#key-kind').value = s.kind || 'api';
  $('#key-name').value = s.name || '';
  $('#key-host').value = (s.hosts || []).join(', ');
  $('#key-how').value = s.how || 'bearer';
  $('#key-header').value = s.header || '';
  $('#key-user').value = s.user || '';
  $('#key-value').value = '';
  $('#key-value').type = 'password';
  $('#key-show').textContent = 'Show';
  $('#key-value').placeholder = k?.value ? 'Saved – leave empty to keep it' : '';
  $('#key-note').value = s.note || '';
  $('#key-ask').checked = s.ask !== false;
  $('#key-agents').checked = !!s.agents;
  $('#key-delete').hidden = !k;
  $('#key-error').textContent = '';
  syncForm();
  openSheet('#key-sheet', true);
}
function readForm() {
  const kind = $('#key-kind').value;
  const how = $('#key-how').value;
  const typed = $('#key-value').value;
  const k = {
    id: editing?.id || 'k' + Date.now().toString(36) + Math.random().toString(36).slice(2, 8),
    kind,
    name: val('#key-name'),
    hosts: kind === 'env' ? [] : [...new Set(splitHosts(val('#key-host')).map((h) => cleanHost(h) || h))],
    how: kind === 'api' ? how : '',
    header: kind === 'api' && (how === 'header' || how === 'query') ? val('#key-header') : '',
    user: kind === 'password' || (kind === 'api' && how === 'basic') ? val('#key-user') : '',
    note: val('#key-note').replace(/\s+/g, ' ').slice(0, 200),
    enabled: editing ? editing.enabled !== false : true,
    ask: $('#key-ask').checked,
    agents: kind === 'env' && $('#key-agents').checked,
    value: (kind === 'password' ? typed : typed.trim()) || editing?.value || '',
  };
  return k;
}
function finish(key) {
  const r = asked;
  asked = null;
  $('#key-value').value = ''; // nothing typed stays in the page
  r?.(key);
}
$('#key-save').onclick = () => {
  const k = readForm();
  const why = keyProblem(k, list().filter((x) => x.id !== k.id).map((x) => x.name));
  if (why) return ($('#key-error').textContent = why);
  const there = keep(editing ? list().map((x) => (x.id === k.id ? k : x)) : [...list(), k]);
  // the agent that asked goes on once the variable is there (closing the form would tell it "no")
  const answer = asked;
  asked = null;
  if (answer) Promise.race([there, new Promise((r) => setTimeout(r, 8000))]).then(() => answer(k));
  openSheet('#key-sheet', false);
  toast('Saved');
};
$('#key-delete').onclick = async () => {
  const k = editing;
  if (!k || !(await confirmSheet(`Delete ${k.name}?`, 'Agents can no longer use it. To make sure nobody can, also revoke it where you got it.', 'Delete', 'Keep'))) return;
  keep(list().filter((x) => x.id !== k.id));
  openSheet('#key-sheet', false);
};
$('#key-show').onclick = () => {
  const f = $('#key-value');
  f.type = f.type === 'password' ? 'text' : 'password';
  $('#key-show').textContent = f.type === 'password' ? 'Show' : 'Hide';
};
$('#key-kind').onchange = $('#key-how').onchange = syncForm;
for (const [v, l] of KINDS) $('#key-kind').append(new Option(l, v));
$('#key-add').onclick = () => openForm();
$('#open-keys').onclick = () => {
  render();
  openSheet('#keys-sheet', true);
};
// closed without saving: the agent that asked is told
new MutationObserver(() => !$('#key-sheet').classList.contains('open') && finish(null)).observe($('#key-sheet'), { attributes: true, attributeFilter: ['class'] });

/** An agent asked for a key and the user said yes: the form, filled in except for the value. → the saved key or null */
hooks.askAgentKey = (spec, signal) =>
  new Promise((resolve) => {
    if (signal?.aborted) return resolve(null);
    finish(null);
    openForm(null, spec);
    asked = resolve;
    signal?.addEventListener('abort', () => asked === resolve && openSheet('#key-sheet', false), { once: true });
  });
render();
