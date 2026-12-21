// Decision 533: "The browser tool in the harness. Can we add adblocking like brave browser"
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { compileFilters, adMatcher, patternRegex, patternToken, siteOf, hostOfUrl, BUILTIN_FILTERS, AD_LISTS } from '../../src/adblock.js';
import { adSettings, looksLikeList, refreshLists, syncBrowser, adVersion } from '../../src/adblockstore.js';

const text = readFileSync(new URL('../fixtures/adblock-filters.txt', import.meta.url), 'utf8');
const fixture = JSON.parse(readFileSync(new URL('../fixtures/adblock-cases.json', import.meta.url), 'utf8'));
const c = compileFilters([text]);
const m = adMatcher(c);
const blocked = (u, p = 'https://blog.example.com/') => !!m.check(u, p);

describe('the filter lists', () => {
  it('block a host and everything under it, by whole host – not a longer name', () => {
    expect(blocked('https://ads.example.net/x.js')).toBe(true);
    expect(blocked('https://sub.ads.example.net/x.js')).toBe(true);
    expect(blocked('https://notads.example.net/x.js')).toBe(false);
    expect(blocked('https://ADS.Example.NET:443/x.js')).toBe(true);
    expect(blocked('https://fine.example.com/app.js')).toBe(false);
  });
  it('third-party and first-party rules go by the site the page is on', () => {
    expect(blocked('https://tracker.example.org/t.js')).toBe(true);
    expect(blocked('https://tracker.example.org/t.js', 'https://www.example.org/')).toBe(false); // its own site
    expect(blocked('https://selfads.example.com/a.js', 'https://www.example.com/')).toBe(true);
    expect(blocked('https://selfads.example.com/a.js', 'https://other.example.net/')).toBe(false);
    expect(siteOf('a.b.example.co.uk')).toBe('example.co.uk');
  });
  it('$domain= limits a rule to some sites, with ~ for exceptions under them', () => {
    expect(blocked('https://cdn.example.io/lib.js', 'https://news.example.com/')).toBe(true);
    expect(blocked('https://cdn.example.io/lib.js', 'https://sport.news.example.com/')).toBe(false);
    expect(blocked('https://cdn.example.io/lib.js')).toBe(false);
  });
  it('exceptions let a request through; $important wins over them; $document switches a site off', () => {
    expect(blocked('https://ads.example.net/allowed/x.js')).toBe(false);
    expect(blocked('https://strong.example.net/s.js')).toBe(true);
    expect(blocked('https://ads.example.net/x.js', 'https://www.trusted.example.com/')).toBe(false);
  });
  it('address patterns: * and ^, | anchors, and a word anywhere', () => {
    expect(blocked('https://img.example.com/banner/728/ad_top.png')).toBe(true);
    expect(blocked('https://img.example.com/banner/ad_top.png')).toBe(false);
    expect(blocked('https://shop.example.com/ads/1.js', 'https://shop.example.com/')).toBe(true);
    expect(blocked('https://shop.example.com/products/1', 'https://shop.example.com/')).toBe(false);
    expect(blocked('https://pixel.example.co.uk/p.gif')).toBe(true);
    expect(blocked('https://pixel.example.co.uk/p.gif?x=1')).toBe(false);
    expect(blocked('https://x.example.com/js/top-ad-slot-1.js')).toBe(true);
    expect(patternRegex('||a.com^')).toBe('^[a-z][a-z0-9+.-]*://(?:[^/?#]*\\.)?a\\.com(?:[^a-zA-Z0-9_.%-]|$)');
    expect(patternToken('/banner/*/ad_')).toBe('banner');
    expect(patternToken('-ad-slot-')).toBe('slot');
  });
  it('leaves out what this browser does not do – popups, $csp, regex rules, scriptlets, procedural selectors, wildcard domains', () => {
    for (const u of ['https://popup.example.net/x.js', 'https://csp.example.net/x.js', 'https://regex.example/x.js']) expect(blocked(u)).toBe(false);
    expect(blocked('https://wild.example.net/x.js', 'https://example.com/')).toBe(false);
    expect(c.counts.skipped).toBe(7);
  });
  it('hides leftovers: everywhere, per site, a site\'s own exceptions, and sites with hiding off', () => {
    expect(m.css('blog.example.com')).toBe('.ad-banner,\ndiv[id^="google_ads_"]{display:none!important}');
    expect(m.css('www.news.example.com')).toBe('div[id^="google_ads_"],\n.promo-box{display:none!important}');
    expect(m.css('plain.example.com')).toBe(''); // $elemhide
    expect(m.css('nogeneric.example.com')).toBe(''); // $generichide and nothing of its own
    expect(m.css('trusted.example.com')).toBe('');
  });
  it('a selector the phone cannot read is left out, not the rule group around it', () => {
    const v = compileFilters(['##.ok\n##.bad[\n'], { validSelector: (s) => !s.includes('[') });
    expect(v.generic).toEqual(['.ok']);
    expect(v.counts.skipped).toBe(1);
  });
  it('the host is read the way the phone reads it', () => {
    expect(hostOfUrl('https://user:pw@Ads.Example.net.:8080/x')).toBe('ads.example.net');
    expect(hostOfUrl('data:text/html,hi')).toBe('');
  });
  it('the built-in list blocks the big networks before any list is downloaded', () => {
    const b = adMatcher(compileFilters([BUILTIN_FILTERS]));
    expect(b.check('https://securepubads.g.doubleclick.net/tag/js/gpt.js', 'https://www.cnn.com/')).toBeTruthy();
    expect(b.check('https://www.google-analytics.com/analytics.js', 'https://example.com/')).toBeTruthy();
    expect(b.check('https://connect.facebook.net/en_US/sdk.js', 'https://example.com/')).toBeTruthy();
    expect(b.check('https://cdn.jsdelivr.net/npm/x.js', 'https://example.com/')).toBeNull();
    expect(b.check('https://www.facebook.com/', 'https://www.facebook.com/')).toBeNull();
  });
  it('the shared cases (AdBlockTest.java reads them too) are what this file decides', () => {
    expect(c).toEqual(fixture.compiled);
    for (const [u, p, want] of fixture.cases) expect(m.check(u, p)).toBe(want);
    for (const [h, css] of Object.entries(fixture.css)) expect(m.css(h)).toBe(css);
  });
});

describe('the lists on the phone', () => {
  const store = () => {
    const kv = new Map();
    let t = 1_000_000;
    const http = [];
    return { kv, http, deps: { get: async (k) => kv.get(k), put: async (k, v) => kv.set(k, v), http: async (u) => (http.push(u), { status: 200, body: `[Adblock Plus 2.0]\n${'! x\n'.repeat(25)}||from-${u.split('/').pop()}^` }), now: () => t }, tick: (ms) => (t += ms) };
  };
  it('defaults: on, the three Brave-like lists, nothing off; sites cleaned', () => {
    const s = adSettings({});
    expect(s.on).toBe(true);
    expect(Object.entries(s.lists).filter(([, v]) => v).map(([k]) => k)).toEqual(['easylist', 'easyprivacy', 'cookies']);
    expect(adSettings({ adOffSites: 'https://www.Example.com/page\nnews.site.org, nonsense' }).off).toEqual(['example.com', 'news.site.org']);
    expect(adSettings({ adBlock: false }).on).toBe(false);
    expect(AD_LISTS.every((l) => l.url.startsWith('https://'))).toBe(true);
  });
  it('downloads what is on and missing, again only after 4 days; a page that is not a list is refused and the old copy kept', async () => {
    const t = store();
    const s = adSettings({});
    expect((await refreshLists(s, t.deps)).map((r) => r.ok)).toEqual([true, true, true]);
    expect(t.http).toHaveLength(3);
    expect(await refreshLists(s, t.deps)).toEqual([]);
    t.tick(5 * 24 * 3600e3);
    t.deps.http = async () => ({ status: 200, body: '<html>Sign in</html>' });
    const r = await refreshLists(s, t.deps);
    expect(r[0]).toMatchObject({ ok: false, error: 'what came back is not a filter list' });
    expect(t.kv.get('adlist:easylist').text).toContain('||from-easylist.txt^');
    expect(looksLikeList('[Adblock Plus]\n' + '!\n'.repeat(30))).toBe(true);
  });
  it('the browser gets the compiled lists only when they changed; on/off and the off sites every time', async () => {
    const t = store();
    const s = adSettings({ adOffSites: 'example.com' });
    await refreshLists(s, t.deps);
    const sent = [];
    let ver = '';
    const browser = { adblockSet: async (o) => sent.push(['set', o]), adblockState: async () => ({ ready: !!ver, version: ver }), adblockLoad: async (o) => (sent.push(['load', JSON.parse(o.json).counts]), (ver = o.version)) };
    expect((await syncBrowser(browser, s, t.deps)).sent).toBe(true);
    expect(sent[0]).toEqual(['set', { on: true, off: ['example.com'] }]);
    expect(sent[1][1].hosts).toBeGreaterThan(100); // the built-in list and the three downloaded
    expect((await syncBrowser(browser, s, t.deps)).sent).toBe(false);
    // your own filters changed: sent again
    const s2 = adSettings({ adCustom: '||mine.example^' });
    expect(await adVersion(s2, t.deps)).not.toBe(ver);
    expect((await syncBrowser(browser, s2, t.deps)).sent).toBe(true);
    // off: only told so
    sent.length = 0;
    expect((await syncBrowser(browser, adSettings({ adBlock: false }), t.deps)).sent).toBe(false);
    expect(sent).toEqual([['set', { on: false, off: [] }]]);
  });
});
