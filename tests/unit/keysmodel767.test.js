// Decision 767, reviewed: whatever is done with the keys, and whenever Android's key store, or the settings, cannot be read or
// Android ends the app: at the first start that can read all of them, every key is there that you saved and did not take away.
// (random runs: a run that fails names its number; MODEL_RUNS=2000 for more)
import { afterAll, beforeAll, expect, it, vi } from 'vitest';
import './helpers/fakeidb.js';
import { keyBox, newProcess, secureStore } from './helpers/keystore.js';

const H = vi.hoisted(() => ({ box: null, page: null, databases: null }));
vi.mock('@capacitor/core', async (orig) => {
  const real = await orig();
  const step = (fn, page = H.page) => async (a) => {
    await page.step();
    const r = await fn(a).then((x) => () => x, (e) => () => { throw e; });
    await page.step();
    return r();
  };
  return { ...real, Capacitor: { ...real.Capacitor, isNativePlatform: () => true, getPlatform: () => 'web', isPluginAvailable: () => false }, registerPlugin: (n) => (n === 'SecureStore' ? { get: step(secureStore(H.box).get), last: secureStore(H.box).last, set: step(secureStore(H.box).set) } : new Proxy({}, { get: () => async () => ({}) })) };
});

const never = new Promise(() => {});
/** One page of the app: after its `ends`th step (a call to the key store, a write to the database: before it or after it) it does nothing any more. */
const newPage = (ends = Infinity) => {
  let died;
  const p = { dead: false, left: ends, over: new Promise((r) => (died = r)), hidden: false };
  p.kill = () => ((p.dead = true), died('killed'));
  p.step = () => (p.dead || --p.left < 0 ? (p.kill(), never) : undefined);
  return p;
};
const realOpen = indexedDB.open;
const wait = globalThis.setTimeout;
let proto, was, dbName;
const idb = () => {
  // each run has a database of its own
  indexedDB.open = (name, v) => {
    const page = H.page;
    const q = realOpen.call(indexedDB, name + dbName, v);
    const outer = {};
    q.onupgradeneeded = () => ((outer.result = q.result), outer.onupgradeneeded?.({ target: outer }));
    q.onsuccess = () => {
      const d = q.result;
      const begin = d.transaction;
      d.transaction = (names, mode) => {
        if (page.dead || (mode === 'readwrite' && page.step())) return { objectStore: () => new Proxy({}, { get: () => () => ({}) }) };
        const tx = begin.call(d, names, mode);
        tx.page = page;
        let done;
        if (mode === 'readwrite') Object.defineProperty(tx, 'oncomplete', { get: () => (page.step() ? undefined : done), set: (f) => (done = f) });
        return tx;
      };
      outer.result = d;
      outer.onsuccess?.();
    };
    return outer;
  };
};
beforeAll(async () => {
  const d = await new Promise((res) => {
    const q = realOpen.call(indexedDB, 'proto');
    q.onupgradeneeded = () => q.result.createObjectStore('kv');
    q.onsuccess = () => res(q.result);
  });
  proto = Object.getPrototypeOf(d.transaction('kv').objectStore('kv'));
  was = proto.get;
  proto.get = function (k) {
    const p = this.tx.page;
    if (k !== 'settings' || !p?.hidden || (p.hidden !== true && --p.hidden < 0)) return was.call(this, k);
    const q = { error: new DOMException('Failed to read large IndexedDB value', 'DataError') };
    wait(() => p.dead || q.onerror?.());
    return q;
  };
  idb();
  vi.stubGlobal('setTimeout', (fn, _ms, ...a) => wait(fn, 0, ...a)); // (the waits between two tries)
  vi.spyOn(console, 'warn').mockImplementation(() => {});
});
afterAll(() => {
  proto.get = was;
  indexedDB.open = realOpen;
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const rnd = (seed) => () => {
  seed = (seed + 0x6d2b79f5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};
/** The keys in these settings, by where they are. */
const keysIn = (s) => ({
  ...Object.fromEntries(['exaKey', 'githubToken'].map((k) => [k, s[k] || ''])),
  ...Object.fromEntries((s.providers || []).map((p) => ['p:' + p.id, p.apiKey || ''])),
  ...Object.fromEntries((s.mcpServers || []).map((m) => ['m:' + m.id, m.oauth?.access || ''])),
});
const withKey = (s, k, v) => {
  if (k.startsWith('p:')) return { ...s, providers: [...(s.providers || []).filter((p) => p.id !== k.slice(2)), { id: k.slice(2), name: k, apiKey: v }] };
  if (k.startsWith('m:')) return { ...s, mcpServers: [...(s.mcpServers || []).filter((p) => p.id !== k.slice(2)), { id: k.slice(2), name: k, oauth: { access: v, refresh: v && v + '-r' } }] };
  return { ...s, [k]: v };
};

async function run(seed, log = []) {
  const r = rnd(seed);
  const one = (list) => list[Math.floor(r() * list.length)];
  dbName = '-' + seed;
  H.box = keyBox();
  const ls = new Map();
  globalThis.localStorage = { getItem: (k) => ls.get(k) ?? null, setItem: (k, v) => void ls.set(k, String(v)), removeItem: (k) => void ls.delete(k) };
  const may = new Map(); // a key → the values it may have now ('' = none)
  const ever = new Map(); // …and all it had
  let n = 0;
  let cut = false; // closed while the settings could not be read: its keys may be there, and its settings not
  let S;
  const start = async (page) => {
    H.page = page;
    vi.resetModules();
    S = await Promise.race([import('../../src/store.js'), page.over]);
    if (S === 'killed') return S;
    S.setSaveErrorHandler(() => {});
    return Promise.race([S.initSettings(), page.over]);
  };
  const allow = (k, v, sure) => may.set(k, new Set(sure ? [v] : [...(may.get(k) || ['']), v]));
  const starts = 2 + Math.floor(r() * 5);
  for (let i = 0; i < starts; i++) {
    const calm = i === 0 || r() < 0.3;
    if (r() < 0.85) newProcess(H.box);
    const page = newPage(r() < 0.35 && i ? Math.floor(r() * 14) : Infinity);
    page.hidden = !calm && r() < 0.35 && (r() < 0.8 ? true : 5 + Math.floor(r() * 4));
    const bad = calm ? 0 : one([0, 0.3, 0.7, 1]);
    const how = one(['none', 'throws']);
    const perKey = new Map();
    const steady = r() < 0.5;
    H.box.can = (alias) => {
      if (!steady) return r() < bad ? how : 'ok';
      if (!perKey.has(alias)) perKey.set(alias, r() < bad ? how : 'ok');
      return perKey.get(alias);
    };
    cut ||= page.hidden && page.left < Infinity;
    log.push(`start ${i + 1}${calm ? '' : ` hidden=${page.hidden} away=${bad} ${how}${steady ? ' steady' : ''}`} ends=${page.left}`);
    let s = await start(page);
    if (s === 'killed') continue;
    log.push(`  has ${JSON.stringify(keysIn(s))}`);
    if (page.hidden && (await Promise.race([S.saveSettings(s), page.over])) === 'killed') continue; // (the app itself, at once: what is in it now is not yours, 760)
    const ops = i === 0 ? 3 : Math.floor(r() * 4);
    for (let o = 0; o < ops; o++) {
      const known = Object.keys(keysIn(s));
      const k = r() < 0.35 ? `${one(['p', 'm'])}:${++n}` : one(known);
      const has = keysIn(s)[k];
      const v = has && r() < 0.35 ? '' : r() < 0.15 ? has || '' : `${k}=${++n}`; // (the last: something else is saved, not a key)
      const typed = v !== (has || '');
      const other = [...(may.get(k) || [])].some(Boolean) && page.hidden; // yours count, once they are back (760)
      if (typed && other) allow(k, v);
      // (until the save is done, either)
      const old = may.get(k);
      if (typed) allow(k, v);
      s = typed ? withKey(s, k, v) : { ...s, language: String(++n) };
      const done = S.saveSettings(s);
      const quick = r() < 0.2 && o + 1 < ops;
      const end = quick ? null : await Promise.race([done, page.over]);
      if (typed) ever.set(k, [...(ever.get(k) || []), v]);
      log.push(`  ${typed ? `${k} := ${v || '-'}` : 'save'} ${quick ? 'and at once' : end || (S.settingsKept() ? 'ok' : 'not kept')}`);
      if (end !== 'killed' && typed && !quick && !other && S.settingsKept()) allow(k, v, true);
      // taken away while an older value could not be read: that may come back once (4)
      if (typed && v === '' && ([...H.box.file.keys()].some((x) => x.endsWith(':kept')) || !S.secureStorageActive())) for (const x of [...(old || []), ...(ever.get(k) || [])]) allow(k, x);
      if (end === 'killed') break;
    }
    if (r() < 0.3) await Promise.race([S.saveSettings(s), page.over]);
    page.kill();
  }
  // everything answers again
  H.box.can = () => 'ok';
  newProcess(H.box);
  let s = await start(newPage());
  await S.saveSettings(s); // (its own first save, waited for)
  const has = keysIn(s);
  log.push(`end ${JSON.stringify(has)}`);
  for (const [k, vs] of may) if (!vs.has(has[k] || '')) throw new Error(`run ${seed}: ${k} is ${has[k] || 'gone'}, not ${[...vs].join(' or ') || 'none'}\n${log.join('\n')}`);
  // what you take away now does not come back, and nothing is left beside
  for (const k of Object.keys(has)) if (r() < 0.5) s = withKey(s, k, '');
  await S.saveSettings(s);
  const want = keysIn(s);
  H.page.kill();
  newProcess(H.box);
  s = await start(newPage());
  await new Promise((res) => wait(res, 2));
  expect(keysIn(s), `run ${seed}, after the end\n${log.join('\n')}`).toEqual(want);
  expect([...H.box.file.keys()].filter((k) => k !== 'key' && !(cut && k.startsWith('secrets:new'))), `run ${seed}\n${log.join('\n')}`).toEqual(['secrets']);
  // …and a start in peace writes nothing to the key store
  H.page.kill();
  const sets = H.box.sets.length;
  await start(newPage());
  await S.saveSettings(await S.loadSettings());
  expect(H.box.sets.length, `run ${seed}: a write at a quiet start`).toBe(sets);
  H.page.kill();
}

it('no key is lost, whatever fails and whenever it is closed', async () => {
  const runs = Number(process.env.MODEL_RUNS) || 100;
  const from = Number(process.env.MODEL_FROM) || 1;
  const failed = [];
  for (let i = from; i < from + runs; i++) {
    const log = [];
    await Promise.race([run(i, log), new Promise((_, rej) => wait(() => rej(new Error(`run ${i} hangs\n${log.join('\n')}`)), 2000))]).catch((e) => failed.push(e.message.length > 9000 ? e.message.slice(0, 9000) : e.message));
  }
  if (process.env.MODEL_RUNS) console.log(`${failed.length} of ${runs} failed\n` + failed.slice(0, 4).join('\n\n'));
  expect(failed.slice(0, 1).join()).toBe('');
}, 600000);

/** Decision 771: only this – a few starts, each with some of Android's keys away, and one key typed at each. The last one typed counts, whatever could be read when. */
async function order(seed) {
  const r = rnd(seed);
  dbName = '-order' + seed;
  H.box = keyBox();
  const ls = new Map();
  globalThis.localStorage = { getItem: (k) => ls.get(k) ?? null, setItem: (k, v) => void ls.set(k, String(v)), removeItem: (k) => void ls.delete(k) };
  const log = [];
  let want = {};
  let S;
  const start = async () => {
    newProcess(H.box);
    H.page = newPage();
    vi.resetModules();
    S = await import('../../src/store.js');
    return S.initSettings();
  };
  const starts = 4 + Math.floor(r() * 7);
  const often = r() < 0.5 ? 1 : 0.4;
  for (let i = 0; i < starts; i++) {
    const away = new Map();
    const refuses = i && r() < 0.15;
    H.box.can = (by, how) => (refuses && how !== 'get' ? 'throws' : (away.has(by) || away.set(by, i && r() < 0.55 ? 'none' : 'ok'), away.get(by)));
    let s = await start();
    log.push(`start ${i + 1} has ${JSON.stringify(keysIn(s))} away ${JSON.stringify([...away])}${refuses ? ' refuses' : ''}`);
    if (r() < 0.5) await S.saveSettings((s = { ...s, language: String(i) }));
    for (const k of i ? [['exaKey', 'p:a', 'm:b'][Math.floor(r() * 3)]] : ['exaKey', 'p:a', 'm:b']) {
      if (i && r() > often) continue;
      s = withKey(s, k, (want[k] = `${k}=${i}`));
      await S.saveSettings(s);
      log.push(`  ${want[k]}`);
    }
    H.page.kill();
  }
  H.box.can = () => 'ok';
  const s = await start();
  await S.saveSettings(s);
  const has = Object.fromEntries(Object.entries(keysIn(s)).filter(([, v]) => v));
  H.page.kill();
  if (Object.keys(want).some((k) => has[k] !== want[k])) throw new Error(`run ${seed}: ${JSON.stringify(has)}, not ${JSON.stringify(want)}\n${log.join('\n')}`);
}

it('of the keys that come back, the last one typed counts (771)', async () => {
  const runs = Number(process.env.MODEL_RUNS) || 150;
  const from = Number(process.env.MODEL_FROM) || 1;
  const failed = [];
  for (let i = from; i < from + runs; i++) await order(i).catch((e) => failed.push(e.message));
  if (process.env.MODEL_RUNS) console.log(`${failed.length} of ${runs} failed (order)\n` + failed.slice(0, 2).join('\n\n'));
  expect(failed.slice(0, 1).join()).toBe('');
}, 600000);
