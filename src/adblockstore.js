// The ad blocker's lists on this phone (decision 533): downloaded from their makers when switched on and again when
// older than 4 days, kept in the app's database, compiled (src/adblock.js) and handed to the phone's browsers, which
// keep the compiled form until a list or a setting changes. deps: { get(key), put(key, value), http(url) → {status,
// body}, now() } – the app's own in adblock-ui.js, fakes in the tests.
import { AD_LISTS, AD_LIST_MAX_AGE, BUILTIN_FILTERS, compileFilters, siteKey } from './adblock.js';

/** The ad blocker's settings as they are kept in prefs, with the defaults filled in. */
export function adSettings(prefs = {}) {
  const lists = {};
  for (const l of AD_LISTS) lists[l.id] = prefs.adLists?.[l.id] ?? l.on;
  const off = [...new Set(String(prefs.adOffSites || '').split(/[\s,]+/).map(siteKey).filter((h) => /^[a-z0-9.-]+\.[a-z0-9-]+$/.test(h)))];
  return { on: prefs.adBlock !== false, lists, off, custom: String(prefs.adCustom || '') };
}

/** A list as downloaded looks like one: an Adblock header or ! comments, and rules – not a sign-in page or an error. */
export const looksLikeList = (t) => /^\s*(\[Adblock[^\]]*\]|!)/i.test(String(t || '')) && String(t).split('\n').length > 20;

/** Lists that are switched on and missing or old: downloaded now. → [{ id, ok, error? }] */
export async function refreshLists(settings, deps, { force = false } = {}) {
  const out = [];
  for (const l of AD_LISTS) {
    if (!settings.lists[l.id]) continue;
    const have = await deps.get(`adlist:${l.id}`).catch(() => null);
    if (!force && have?.text && deps.now() - (have.at || 0) < AD_LIST_MAX_AGE) continue;
    try {
      const r = await deps.http(l.url);
      if (r.status !== 200) throw new Error(`the site answered ${r.status}`);
      if (!looksLikeList(r.body)) throw new Error('what came back is not a filter list');
      await deps.put(`adlist:${l.id}`, { text: r.body, at: deps.now(), bytes: r.body.length });
      out.push({ id: l.id, ok: true });
    } catch (e) {
      // the copy from before stays in use; the error is shown beside the list
      await deps.put(`adlist:${l.id}`, { ...(have || {}), error: String(e?.message || e), triedAt: deps.now() }).catch(() => {});
      out.push({ id: l.id, ok: false, error: String(e?.message || e) });
    }
  }
  return out;
}

/** What the compiled filters are made of – the browsers are sent them again only when this changes. */
export async function adVersion(settings, deps) {
  const parts = ['v1'];
  for (const l of AD_LISTS) {
    if (!settings.lists[l.id]) continue;
    const have = await deps.get(`adlist:${l.id}`).catch(() => null);
    if (have?.text) parts.push(`${l.id}@${have.at}`);
  }
  let h = 0;
  for (const ch of settings.custom) h = (h * 31 + ch.charCodeAt(0)) | 0;
  parts.push(`custom:${settings.custom.length}:${h}`);
  return parts.join(';');
}

/** The texts to compile: the app's own short list, the downloaded ones that are on, and the user's own filters. */
export async function adTexts(settings, deps) {
  const texts = [BUILTIN_FILTERS];
  for (const l of AD_LISTS) {
    if (!settings.lists[l.id]) continue;
    const have = await deps.get(`adlist:${l.id}`).catch(() => null);
    if (have?.text) texts.push(have.text);
  }
  if (settings.custom.trim()) texts.push(settings.custom);
  return texts;
}

/**
 * The browsers brought up to date: on/off and the sites it is off for, and the compiled lists when they changed.
 * browser: the native plugin (adblockState / adblockSet / adblockLoad). → { sent: bool, counts? }
 */
export async function syncBrowser(browser, settings, deps, { validSelector } = {}) {
  if (!browser?.adblockSet) return { sent: false };
  await browser.adblockSet({ on: settings.on, off: settings.off });
  if (!settings.on) return { sent: false };
  const want = await adVersion(settings, deps);
  const st = await browser.adblockState().catch(() => null);
  if (st?.ready && st.version === want) return { sent: false };
  const c = compileFilters(await adTexts(settings, deps), { validSelector });
  await browser.adblockLoad({ json: JSON.stringify(c), version: want });
  await deps.put('adlist:counts', { ...c.counts, at: deps.now(), version: want }).catch(() => {});
  return { sent: true, counts: c.counts };
}
