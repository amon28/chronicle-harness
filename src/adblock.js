// Ad and tracker blocking for the assistant's browser (decision 532, owner: "The browser tool in the harness. Can we
// add adblocking like brave browser"). Filter lists in the common Adblock Plus / EasyList syntax are read here into a
// compact form the phone's browser (BrowserPlugin / AdBlock.java) checks every request against, and the CSS that hides
// what is left of an ad on the page. The lists are downloaded by the phone itself from their makers (easylist.to,
// fanboy.co.nz) – none is shipped in the app; a short list of the big ad and tracker networks, written here, works
// before the first download.
//
// What is read: host rules (||ads.example.com^, with $third-party, $domain=, $important), address patterns
// (/banner/*/ad_, ||site.com/ads/), exceptions (@@), whole-site exceptions ($document, $elemhide, $generichide), and
// element hiding (##.ad-box, site.com##.promo, site.com#@#.ad-box). Left out: popup-only rules, $csp, $redirect,
// $removeparam, scriptlets (##+js) and procedural selectors (:has-text, :-abp-…) – each counted in `skipped`.
// This file is the reference: AdBlock.java does the same checks with the same compiled data.

/** The lists that can be switched on, with where the phone downloads them. */
export const AD_LISTS = [
  { id: 'easylist', name: 'EasyList', what: 'ads', url: 'https://easylist.to/easylist/easylist.txt', on: true },
  { id: 'easyprivacy', name: 'EasyPrivacy', what: 'trackers', url: 'https://easylist.to/easylist/easyprivacy.txt', on: true },
  { id: 'cookies', name: 'EasyList Cookie List', what: 'cookie notices', url: 'https://secure.fanboy.co.nz/fanboy-cookiemonster.txt', on: true },
  { id: 'annoyances', name: "Fanboy's Annoyance List", what: 'newsletter pop-ups, chat boxes, “open in app” banners', url: 'https://secure.fanboy.co.nz/fanboy-annoyance.txt', on: false },
];
/** Downloaded again when older than this (EasyList says it expires in 4 days). */
export const AD_LIST_MAX_AGE = 4 * 24 * 3600 * 1000;

/** Before any list is downloaded (and with them): the big ad and tracker networks, by name. Written for this app. */
export const BUILTIN_FILTERS = [
  'doubleclick.net', 'googlesyndication.com', 'googleadservices.com', 'google-analytics.com', 'googletagservices.com', 'adservice.google.com',
  'pagead2.googlesyndication.com', 'imasdk.googleapis.com', 'amazon-adsystem.com', 'adnxs.com', 'adsrvr.org', 'rubiconproject.com',
  'pubmatic.com', 'openx.net', 'criteo.com', 'criteo.net', 'taboola.com', 'outbrain.com', 'revcontent.com', 'mgid.com', 'zergnet.com',
  'adform.net', 'smartadserver.com', 'casalemedia.com', 'indexww.com', 'sharethrough.com', 'triplelift.com', 'teads.tv', 'yieldmo.com',
  '33across.com', 'bidswitch.net', 'contextweb.com', 'sovrn.com', 'lijit.com', 'media.net', 'moatads.com', 'adsafeprotected.com',
  'doubleverify.com', 'scorecardresearch.com', 'quantserve.com', 'quantcount.com', 'chartbeat.com', 'hotjar.com', 'mouseflow.com',
  'fullstory.com', 'crazyegg.com', 'clarity.ms', 'newrelic.com', 'nr-data.net', 'segment.io', 'mixpanel.com', 'amplitude.com',
  'branch.io', 'adjust.com', 'appsflyer.com', 'kochava.com', 'facebook.net/tr', 'connect.facebook.net', 'ads-twitter.com', 'analytics.twitter.com',
  'ads.linkedin.com', 'px.ads.linkedin.com', 'analytics.tiktok.com', 'ads.tiktok.com', 'bat.bing.com', 'ads.yahoo.com', 'advertising.com',
  'adtechus.com', 'yieldlab.net', 'popads.net', 'popcash.net', 'propellerads.com', 'exoclick.com', 'juicyads.com', 'trafficjunky.net',
  'adsterra.com', 'hilltopads.net', 'onclickads.net', 'adcash.com', 'zedo.com', 'serving-sys.com', 'innovid.com', 'spotxchange.com',
  'springserve.com', 'adcolony.com', 'unityads.unity3d.com', 'applovin.com', 'inmobi.com', 'vungle.com', 'chartboost.com', 'startappservice.com',
  'yandex.ru/ads', 'an.yandex.ru', 'mc.yandex.ru', 'hm.baidu.com', 'cnzz.com', 'umeng.com', 'tns-counter.ru', 'top-fwz1.mail.ru',
  'onesignal.com', 'pushcrew.com', 'pushengage.com', 'subscribers.com', 'cdn.cookielaw.org/consent', 'krxd.net', 'bluekai.com', 'exelator.com',
  'demdex.net', 'omtrdc.net', 'everesttech.net', 'agkn.com', 'rlcdn.com', 'tapad.com', 'adsymptotic.com', 'id5-sync.com', 'liadm.com',
].map((h) => (h.includes('/') ? `||${h}` : `||${h}^`)).join('\n');

const clean = (s) => String(s || '').trim();
const RE_SPECIAL = /[.+?${}()[\]\\/]/g; // the same escapes work in Java's regex
/** An address pattern → a regex source both JS and Java read the same way. */
export function patternRegex(p) {
  let s = p;
  let start = '';
  let end = '';
  if (s.startsWith('||')) {
    start = '^[a-z][a-z0-9+.-]*://(?:[^/?#]*\\.)?';
    s = s.slice(2);
  } else if (s.startsWith('|')) {
    start = '^';
    s = s.slice(1);
  }
  if (s.endsWith('|')) {
    end = '$';
    s = s.slice(0, -1);
  }
  // a | inside is a plain character: escaped first, before ^ brings in its own alternation
  const body = s
    .replace(RE_SPECIAL, (c) => `\\${c}`)
    .replace(/\|/g, '\\|')
    .replace(/\*+/g, '.*')
    .replace(/\^/g, '(?:[^a-zA-Z0-9_.%-]|$)');
  return start + body + end;
}
/**
 * The word a pattern is filed under: a run of 3+ letters/digits that is a whole word of any address it matches (not
 * next to a * or an open end). '' = none (checked for every request – few are).
 */
export function patternToken(p) {
  const s = p.replace(/^\|\|?/, '').replace(/\|$/, '');
  let best = '';
  const re = /[a-z0-9%]{3,}/gi;
  for (let m; (m = re.exec(s)); ) {
    const a = m.index;
    const b = a + m[0].length;
    const before = a === 0 ? (p.startsWith('|') ? '/' : '*') : s[a - 1];
    const after = b === s.length ? (p.endsWith('|') || p.endsWith('^') ? '/' : '*') : s[b];
    if (before === '*' || after === '*') continue;
    const t = m[0].toLowerCase();
    if (t.length > best.length) best = t;
  }
  return best;
}
const TYPES = new Set(['script', 'image', 'stylesheet', 'object', 'xmlhttprequest', 'subdocument', 'media', 'font', 'other', 'ping', 'websocket', 'webrtc', 'all', 'xhr', 'css', 'frame', '1p', 'first-party', 'third-party', '3p', 'match-case', 'important', 'document', 'doc', 'popup', 'elemhide', 'ehide', 'generichide', 'ghide']);
const NEG_TYPES = /^~(script|image|stylesheet|object|xmlhttprequest|subdocument|media|font|other|ping|websocket|xhr|css|frame)$/;
/** The hosts a $domain= option names: { d: [incl], nd: [excl] } – wildcards (site.*) are left out. */
function domains(v) {
  const d = [];
  const nd = [];
  for (const x of v.split('|')) {
    const h = x.replace(/^~/, '').toLowerCase();
    if (!/^[a-z0-9.-]+\.[a-z0-9-]+$/.test(h)) continue;
    (x.startsWith('~') ? nd : d).push(h);
  }
  return { d, nd };
}
/** One network rule → { kind, host?, re?, t?, opts } or null (left out). */
function networkRule(line) {
  let s = line;
  const x = s.startsWith('@@');
  if (x) s = s.slice(2);
  let opts = '';
  const di = s.lastIndexOf('$');
  if (di > 0 && !/[/]$/.test(s) && !s.slice(di).includes('/')) {
    opts = s.slice(di + 1);
    s = s.slice(0, di);
  } else if (di === 0) return null;
  const o = { tp: 0, imp: false, mc: false, d: [], nd: [], doc: false, ehide: false, ghide: false };
  let popupOnly = false;
  if (opts) {
    let types = 0;
    let popup = false;
    for (const raw of opts.split(',')) {
      const k = raw.trim().toLowerCase();
      if (!k) continue;
      if (k === 'third-party' || k === '3p') o.tp = 1;
      else if (k === '~third-party' || k === 'first-party' || k === '1p' || k === '~3p') o.tp = 2;
      else if (k === 'important') o.imp = true;
      else if (k === 'match-case') o.mc = true;
      else if (k === 'popup') popup = true;
      else if (k === 'document' || k === 'doc') (o.doc = true), types++;
      else if (k === 'elemhide' || k === 'ehide') o.ehide = true;
      else if (k === 'generichide' || k === 'ghide') o.ghide = true;
      else if (k.startsWith('domain=') || k.startsWith('from=')) Object.assign(o, domains(k.slice(k.indexOf('=') + 1)));
      else if (TYPES.has(k)) types++;
      else if (NEG_TYPES.test(k)) types++;
      else return null; // $csp, $redirect, $removeparam, $badfilter… – not something this browser does
    }
    popupOnly = popup && !types;
    // a domain= rule whose every domain was a wildcard: no domain left to limit it to – leave it out, not everywhere
    if (/(^|,)(domain|from)=/.test(opts.toLowerCase()) && !o.d.length && !o.nd.length) return null;
  }
  if (popupOnly) return null;
  if ((o.ehide || o.ghide) && !x) return null;
  if (!s || s === '*' || s === '|' || s === '||') {
    if (!x || !(o.doc || o.ehide || o.ghide)) return null;
  }
  if (s.startsWith('/') && s.endsWith('/') && s.length > 2) return null; // a regex rule: left out
  const host = /^\|\|([a-z0-9.-]+\.[a-z0-9-]+)\^?\|?$/i.exec(s);
  // a whole site switched off (@@||site^$document) or its hiding (elemhide / generichide)
  if (x && host && (o.doc || o.ehide || o.ghide) && !o.d.length) return { kind: o.doc ? 'docOff' : o.ehide ? 'noHide' : 'noGeneric', host: host[1].toLowerCase() };
  if (o.ehide || o.ghide) return null;
  if (host && !o.d.length && !o.nd.length && !o.mc) return { kind: x ? 'allowHost' : 'blockHost', host: host[1].toLowerCase(), tp: o.tp, imp: o.imp };
  const re = patternRegex(o.mc ? s : s.toLowerCase());
  const r = { kind: x ? 'allowRe' : 'blockRe', re, t: patternToken(s), tp: o.tp, imp: o.imp, mc: o.mc };
  if (o.d.length) r.d = o.d;
  if (o.nd.length) r.nd = o.nd;
  return r;
}
const PROCEDURAL = /:-abp-|:has-text|:contains|:matches-|:xpath|:upward|:remove|:style\(|:min-text-length|:watch-attr|:others|:if\(|:if-not|:nth-ancestor|:-ext-/;
/**
 * Lists → the compiled filters. texts: [string]; validSelector(sel) → bool (in the app: the WebView's own CSS parser,
 * so one bad selector cannot switch off a whole rule). → compiled (JSON-safe), with counts.
 */
export function compileFilters(texts, { validSelector = () => true } = {}) {
  const block = new Map(); // host → [tp, imp]
  const allow = new Map();
  const pats = [];
  const docOff = new Set();
  const noHide = new Set();
  const noGeneric = new Set();
  const generic = new Set();
  const site = {};
  const siteOff = {};
  let skipped = 0;
  for (const text of texts) {
    for (const raw of String(text || '').split(/\r?\n/)) {
      const line = raw.trim();
      if (!line || line.startsWith('!') || line.startsWith('[')) continue;
      const hm = /^([^#]*?)(##|#@#)(.+)$/.exec(line);
      if (hm || /#[?$%]#|#@[?$%]#/.test(line)) {
        if (!hm || hm[3].startsWith('+js') || hm[3].startsWith('^') || PROCEDURAL.test(hm[3]) || /#[?$%@]/.test(hm[1])) {
          skipped++;
          continue;
        }
        const sel = hm[3].trim();
        if (!validSelector(sel)) {
          skipped++;
          continue;
        }
        const hosts = hm[1] ? hm[1].split(',').map((h) => h.trim().toLowerCase()) : [];
        const incl = hosts.filter((h) => h && !h.startsWith('~') && /^[a-z0-9.-]+\.[a-z0-9-]+$/.test(h));
        if (hm[2] === '#@#') {
          for (const h of incl) (siteOff[h] ||= []).push(sel);
          if (!incl.length) skipped++;
          continue;
        }
        if (!hosts.length) generic.add(sel);
        else if (incl.length) for (const h of incl) (site[h] ||= []).push(sel);
        else skipped++; // only ~exclusions (everywhere but…): left out
        continue;
      }
      const r = networkRule(line);
      if (!r) {
        skipped++;
        continue;
      }
      if (r.kind === 'blockHost') {
        const old = block.get(r.host);
        // the widest wins: everywhere (0) over third- or first-party only; important stays important
        block.set(r.host, [old && old[0] !== r.tp ? 0 : r.tp, (old?.[1] || r.imp) ? 1 : 0]);
      } else if (r.kind === 'allowHost') {
        const old = allow.get(r.host);
        allow.set(r.host, [old && old[0] !== r.tp ? 0 : r.tp]);
      } else if (r.kind === 'docOff') docOff.add(r.host);
      else if (r.kind === 'noHide') noHide.add(r.host);
      else if (r.kind === 'noGeneric') noGeneric.add(r.host);
      else {
        const { kind, ...rest } = r;
        pats.push({ x: kind === 'allowRe' ? 1 : 0, ...rest });
      }
    }
  }
  const pairs = (m) => [...m].map(([h, v]) => [h, ...v]);
  return {
    v: 1,
    block: pairs(block),
    allow: pairs(allow),
    pats,
    docOff: [...docOff],
    noHide: [...noHide],
    noGeneric: [...noGeneric],
    generic: [...generic],
    site,
    siteOff,
    counts: { hosts: block.size, patterns: pats.filter((p) => !p.x).length, exceptions: allow.size + pats.filter((p) => p.x).length, hiding: generic.size + Object.values(site).reduce((n, a) => n + a.length, 0), skipped },
  };
}

/** example.co.uk → example.co.uk; ads.example.com → example.com (close enough to tell first from third party). */
export function siteOf(host) {
  const parts = String(host || '').toLowerCase().split('.').filter(Boolean);
  if (parts.length <= 2) return parts.join('.');
  const two = parts.slice(-2);
  const short = two[1].length === 2 && two[0].length <= 3; // co.uk, com.au, ne.jp…
  return parts.slice(short ? -3 : -2).join('.');
}
/** host and the domains above it: a.b.example.com, b.example.com, example.com (not com). */
export function hostChain(host) {
  const out = [];
  let h = String(host || '').toLowerCase();
  while (h.includes('.')) {
    out.push(h);
    h = h.slice(h.indexOf('.') + 1);
  }
  return out;
}
/** An address's host, the way AdBlock.java reads it: lower case, no user, port or final dot. '' when there is none. */
export function hostOfUrl(u) {
  const m = /^[a-z][a-z0-9+.-]*:\/\/([^/?#]*)/i.exec(String(u || ''));
  if (!m) return '';
  let h = m[1].slice(m[1].lastIndexOf('@') + 1);
  if (h.startsWith('[')) return h.slice(0, h.indexOf(']') + 1).toLowerCase();
  const c = h.indexOf(':');
  if (c >= 0) h = h.slice(0, c);
  return h.toLowerCase().replace(/\.$/, '');
}
const tokens = (url) => url.toLowerCase().match(/[a-z0-9%]{3,}/g) || [];

/**
 * The filters made ready to check requests: the lookups AdBlock.java builds too. → { check(url, pageUrl) → rule or
 * null, css(host) → text }
 */
export function adMatcher(c) {
  const block = new Map((c?.block || []).map(([h, tp, imp]) => [h, { tp, imp }]));
  const allow = new Map((c?.allow || []).map(([h, tp]) => [h, { tp }]));
  const byToken = new Map();
  const loose = [];
  for (const p of c?.pats || []) {
    const rule = { ...p, rx: new RegExp(p.re, p.mc ? '' : 'i') };
    if (p.t) (byToken.get(p.t) || byToken.set(p.t, []).get(p.t)).push(rule);
    else loose.push(rule);
  }
  const docOff = new Set(c?.docOff || []);
  const noHide = new Set(c?.noHide || []);
  const noGeneric = new Set(c?.noGeneric || []);
  const hostOf = hostOfUrl;
  const fits = (r, third, pageChain) => {
    if (r.tp === 1 && !third) return false;
    if (r.tp === 2 && third) return false;
    if (r.nd?.some((d) => pageChain.includes(d))) return false;
    if (r.d && !r.d.some((d) => pageChain.includes(d))) return false;
    return true;
  };
  return {
    check(url, pageUrl) {
      const host = hostOf(url);
      if (!host) return null;
      const page = hostOf(pageUrl) || host;
      const pageChain = hostChain(page);
      if (pageChain.some((h) => docOff.has(h))) return null;
      const third = siteOf(host) !== siteOf(page);
      const chain = hostChain(host);
      let hit = null;
      let imp = false;
      for (const h of chain) {
        const b = block.get(h);
        if (b && fits(b, third, pageChain)) {
          hit = `||${h}^`;
          imp = !!b.imp;
          break;
        }
      }
      const cands = [...tokens(url).flatMap((t) => byToken.get(t) || []), ...loose];
      if (!hit || !imp)
        for (const r of cands)
          if (!r.x && fits(r, third, pageChain) && r.rx.test(url)) {
            hit ||= r.re;
            imp ||= !!r.imp;
            if (imp) break;
          }
      if (!hit || imp) return hit;
      for (const h of chain) {
        const a = allow.get(h);
        if (a && fits(a, third, pageChain)) return null;
      }
      for (const r of cands) if (r.x && fits(r, third, pageChain) && r.rx.test(url)) return null;
      return hit;
    },
    css(host) {
      const chain = hostChain(host);
      if (chain.some((h) => docOff.has(h) || noHide.has(h))) return '';
      const off = new Set(chain.flatMap((h) => c?.siteOff?.[h] || []));
      const own = chain.flatMap((h) => c?.site?.[h] || []).filter((s) => !off.has(s));
      const gen = chain.some((h) => noGeneric.has(h)) ? [] : (c?.generic || []).filter((s) => !off.has(s));
      return hideCss([...gen, ...own]);
    },
  };
}
/** Selectors → one stylesheet that hides them: in groups, so it stays small (each one was checked on its own). */
export function hideCss(sels) {
  const out = [];
  for (let i = 0; i < sels.length; i += 50) out.push(`${sels.slice(i, i + 50).join(',\n')}{display:none!important}`);
  return out.join('\n');
}
/** The site part of an address, for the "off on these sites" list: https://www.x.com/a → x.com */
export const siteKey = (s) => {
  const t = clean(s).toLowerCase();
  let h = t;
  try {
    h = new URL(/^[a-z]+:\/\//.test(t) ? t : `https://${t}`).hostname;
  } catch {
    /* as typed */
  }
  return h.replace(/^www\./, '');
};
