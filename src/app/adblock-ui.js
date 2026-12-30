// The ad blocker's settings and upkeep (decision 533): the lists on Settings › Tools & agent › 🛡 Ad blocker, and the
// phone's browsers kept up to date – at start (on/off and the sites it is off for), when the settings are saved, and
// before the assistant opens a page (the lists downloaded again when older than 4 days, in the background).
import { $, el, hooks, pref, state, toast } from './core.js';
import { setPref } from './extras.js';
import { adStore } from '../store.js';
import { canFetchAnySite, httpGet } from '../api.js';
import { AD_LISTS } from '../adblock.js';
import { adSettings, refreshLists, syncBrowser } from '../adblockstore.js';
import { nativeBrowser, setAdblockSync } from '../browsercontrol.js';
import '../browserrest.js'; // its switch (Settings › Data › Speed switches)

// tests answer the downloads themselves (globalThis.__ocmAdHttp); a web build cannot fetch the lists (no CORS there)
const deps = { get: adStore.get, put: adStore.put, http: (url) => (globalThis.__ocmAdHttp ? globalThis.__ocmAdHttp(url) : httpGet(url, {}, 90000)), now: () => Date.now() };
const canDownload = () => canFetchAnySite || !!globalThis.__ocmAdHttp;
// a selector the phone's own CSS reads – one it cannot read would switch off the 49 others in its group
const validSelector = (sel) => {
  try {
    return CSS.supports(`selector(${sel})`);
  } catch {
    return false;
  }
};
const settings = () => adSettings(state.settings.prefs || {});
let syncing = null;
/** The browsers brought up to date (one at a time). → { sent, counts? } */
export function adblockSync() {
  syncing = (syncing || Promise.resolve())
    .catch(() => {})
    .then(() => syncBrowser(nativeBrowser(), settings(), deps, { validSelector }))
    .catch((e) => (console.warn('ad blocker', e), { sent: false, error: String(e?.message || e) }));
  return syncing;
}
let refreshed = false;
/** Before the assistant's browser opens a page: up to date now, and old lists downloaded again in the background. */
async function beforeOpen() {
  const s = settings();
  if (!s.on) return adblockSync();
  if (!refreshed && canDownload()) {
    refreshed = true;
    refreshLists(s, deps)
      .then((r) => r.some((x) => x.ok) && adblockSync())
      .catch(() => {})
      .finally(() => setTimeout(() => (refreshed = false), 6 * 3600e3)); // looked at again after a few hours
  }
  // the first time on this phone this compiles the lists (a second or two); afterwards only checks the version
  await Promise.race([adblockSync(), new Promise((r) => setTimeout(r, 8000))]);
}
setAdblockSync(beforeOpen);
hooks.adblockSync = adblockSync;
// at start: the browsers keep the compiled lists themselves, but not the on/off switch and the sites it is off for
setTimeout(() => nativeBrowser()?.adblockSet && adblockSync(), 4000);

const ago = (t) => {
  const m = Math.round((Date.now() - t) / 60000);
  return m < 60 ? `${Math.max(1, m)} min ago` : m < 48 * 60 ? `${Math.round(m / 60)} h ago` : `${Math.round(m / 1440)} days ago`;
};
const mb = (n) => (n >= 1e6 ? `${(n / 1e6).toFixed(1)} MB` : `${Math.round(n / 1e3)} KB`);
/** The lists with their switches, when each was downloaded, and what the blocker holds now. */
async function renderAdLists() {
  const box = $('#adblock-lists');
  if (!box) return;
  // (read first, shown all at once: a change saved while half of them stood there switched the others back, decision 760)
  const had = await Promise.all(AD_LISTS.map((l) => deps.get(`adlist:${l.id}`).catch(() => null)));
  const s = settings();
  box.replaceChildren();
  for (const [i, l] of AD_LISTS.entries()) {
    const have = had[i];
    const row = el('label', 'toggle adlist-row');
    const cb = el('input', 'adlist-on');
    cb.type = 'checkbox';
    cb.dataset.id = l.id;
    cb.checked = !!s.lists[l.id];
    cb.onchange = () => setPref('adLists', { ...settings().lists, ...pref('adLists'), [l.id]: cb.checked });
    const when = have?.text ? `${mb(have.bytes || have.text.length)} · ${ago(have.at)}` : 'not downloaded yet';
    const txt = el('span', null, l.name);
    txt.append(el('small', 't-hint', `${l.what} – ${when}${have?.error ? ` · last try failed: ${have.error}` : ''}`));
    row.append(cb, txt);
    box.append(row);
  }
  const c = await deps.get('adlist:counts').catch(() => null);
  const line = c ? `${c.hosts.toLocaleString()} hosts, ${c.patterns.toLocaleString()} address patterns, ${c.hiding.toLocaleString()} hiding rules` : '';
  $('#adblock-status').textContent = line;
  $('#adblock-sum').textContent = s.on ? (c ? `· on · ${c.hosts.toLocaleString()} hosts` : '· on') : '· off';
}
hooks.renderAdLists = renderAdLists;
$('#adblock-box')?.addEventListener('toggle', () => $('#adblock-box').open && renderAdLists());
$('#adblock-update')?.addEventListener('click', async () => {
  const b = $('#adblock-update');
  b.disabled = true;
  $('#adblock-status').textContent = 'Downloading…';
  try {
    const s = settings();
    const r = await refreshLists(s, deps, { force: true });
    const bad = r.filter((x) => !x.ok);
    const done = await syncBrowser(nativeBrowser(), s, deps, { validSelector });
    toast(bad.length ? `Could not update ${bad.map((x) => x.id).join(', ')}: ${bad[0].error}` : done.sent ? 'Lists updated' : 'Lists downloaded', 4000);
  } catch (e) {
    toast(`Could not update the lists: ${e.message}`, 5000);
  } finally {
    b.disabled = false;
    renderAdLists();
  }
});
