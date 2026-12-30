// Keys Android could not read at one start, for longer than the app waits (decision 767): the next start has them, and what you typed meanwhile too.
import { afterAll, afterEach, beforeAll, beforeEach, expect, it, vi } from 'vitest';
import './helpers/fakeidb.js';
import { keyBox, newProcess, secureStore } from './helpers/keystore.js';

const H = vi.hoisted(() => ({ box: null, hidden: false, full: 0, cut: null, page: 0 }));
vi.mock('@capacitor/core', async (orig) => {
  const real = await orig();
  const never = new Promise(() => {});
  // (a page that is gone calls nothing any more; H.cut: Android closes the app right before this call)
  const from = (page, fn) => async (a) => (page !== H.page || (H.cut?.(a) && ++H.page) ? never : fn(a));
  return { ...real, Capacitor: { ...real.Capacitor, isNativePlatform: () => true, getPlatform: () => 'web', isPluginAvailable: () => false }, registerPlugin: (n) => (n === 'SecureStore' ? { get: from(H.page, secureStore(H.box).get), set: from(H.page, secureStore(H.box).set) } : new Proxy({}, { get: () => async () => ({}) })) };
});
const m = new Map();
let S, proto, was;
const start = async () => {
  H.page++;
  newProcess(H.box);
  vi.resetModules();
  S = await import('../../src/store.js');
  return await S.initSettings();
};
const kept = () => H.box.file.get('secrets:kept') || [];
const saveds = (name) => JSON.parse(H.box.file.get(name)?.text || '{}');
const wait = globalThis.setTimeout;
beforeAll(async () => {
  vi.stubGlobal('setTimeout', (fn, ms, ...a) => wait(fn, ms > 90 ? 2 : ms, ...a)); // (the waits between two tries)
  const d = await new Promise((res) => {
    const q = indexedDB.open('proto');
    q.onupgradeneeded = () => q.result.createObjectStore('kv');
    q.onsuccess = () => res(q.result);
  });
  proto = Object.getPrototypeOf(d.transaction('kv').objectStore('kv'));
  was = { get: proto.get, put: proto.put };
  proto.get = function (k) {
    if (k !== 'settings' || !H.hidden) return was.get.call(this, k);
    const q = { error: new DOMException('Failed to read large IndexedDB value', 'DataError') };
    setTimeout(() => q.onerror?.());
    return q;
  };
  proto.put = function (v, k) {
    if (k === 'settings' && H.full-- > 0) throw new Error('quota full');
    return was.put.call(this, v, k);
  };
});
afterAll(() => (Object.assign(proto, was), vi.unstubAllGlobals()));
beforeEach(async () => {
  H.box = keyBox();
  Object.assign(H, { hidden: false, full: 0, cut: null });
  m.clear();
  globalThis.localStorage = { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => void m.set(k, String(v)), removeItem: (k) => void m.delete(k) };
  await start();
  await S.saveSettings({ apiKey: 'top', providers: [{ id: 'a', name: 'desk', apiKey: 'key-a' }, { id: 'b', name: 'other', apiKey: 'key-b' }], mcpServers: [{ id: 'm', name: 'mail', oauth: { access: 'x', refresh: 'y' } }] });
});
const away = (yes, only) => (H.box.can = (by) => (yes && (!only || by === only) ? 'none' : 'ok'));
afterEach(() => H.page++);

it('one start without the keys, with saves in it, loses none', async () => {
  away(true);
  const s = await start();
  const lost = vi.fn();
  S.setSecretsLostHandler(lost);
  expect(s.providers[0].apiKey).toBe('');
  await vi.waitFor(() => expect(lost).toHaveBeenCalled());
  await S.saveSettings({ ...s, language: 'en' }); // (the app itself, at once)
  await S.saveSettings({ ...s, providers: [{ ...s.providers[0] }, { ...s.providers[1], apiKey: 'typed-b' }] });
  away(false);
  const now = await start();
  expect([now.apiKey, now.providers.map((p) => p.apiKey), now.mcpServers[0].oauth]).toEqual(['top', ['key-a', 'typed-b'], { access: 'x', refresh: 'y' }]);
  // saved together by the start itself: a key you remove from now on stays away
  await vi.waitFor(() => expect(kept()).toEqual([]));
  await S.saveSettings({ ...now, apiKey: '' });
  const last = await start();
  expect([last.apiKey, last.providers.map((p) => p.apiKey)]).toEqual(['', ['key-a', 'typed-b']]);
  const n = H.box.sets.length;
  await S.saveSettings({ ...last, language: 'de' });
  expect(H.box.sets.length).toBe(n);
});

it('starts in peace write nothing to the key store, and what you take away stays away', async () => {
  let s = await start();
  const n = H.box.sets.length;
  await S.saveSettings({ ...s, language: 'de' });
  for (let i = 0; i < 3; i++) await start();
  expect(H.box.sets.length).toBe(n);
  s = S.loadSettings();
  await S.saveSettings({ ...s, apiKey: '', providers: [{ ...s.providers[0], apiKey: 'changed' }, s.providers[1]] });
  s = await start();
  expect([s.apiKey, s.providers.map((p) => p.apiKey), [...H.box.file.keys()], H.box.aliases.size]).toEqual(['', ['changed', 'key-b'], ['secrets'], 1]);
});

/** A start that cannot read the settings: a new endpoint with its key, and a key for speech. */
const besideThem = async () => {
  H.hidden = true;
  const s = await start();
  await S.saveSettings(s); // (the app itself, at once)
  await S.saveSettings({ ...s, elevenKey: 'typed', providers: [{ id: 'n', name: 'new', apiKey: 'key-n' }] });
  H.hidden = false;
};
const all = (s) => [s.apiKey, s.elevenKey || '', s.providers.map((p) => p.apiKey)];
const EACH = ['top', 'typed', ['key-a', 'key-b', 'key-n']];

it('keys typed while the settings could not be read: the settings are back at a start that cannot read those keys', async () => {
  await besideThem();
  H.box.can = (by, how) => (how === 'get' && H.box.sets.length ? 'none' : 'ok');
  expect(all(await start())).toEqual(['', '', ['', '', '']]);
  await S.saveSettings(S.loadSettings());
  expect(H.box.file.has('secrets:new')).toBe(false);
  away(false);
  expect(all(await start())).toEqual(EACH);
  await vi.waitFor(() => expect([...H.box.file.keys()]).toEqual(['secrets']));
  expect(all(await start())).toEqual(EACH);
});

it('…or that cannot read only the old ones: the typed ones were not saved with them', async () => {
  await besideThem();
  const real = H.box.can;
  H.box.can = () => (H.box.known.has('secrets:new') && !H.box.known.has('secrets') ? 'none' : 'ok');
  expect(all(await start())).toEqual(['top', 'typed', ['', '', 'key-n']]); // ('top' was there to read at the start before)
  await S.saveSettings(S.loadSettings());
  expect(saveds('secrets').providers).toEqual({ n: 'key-n' });
  H.box.can = real;
  expect(all(await start())).toEqual(EACH);
});

it('…and closed before all of that was saved', async () => {
  await besideThem();
  H.box.can = (by, how) => (how === 'get' ? 'none' : 'ok');
  let shut = false;
  H.cut = (a) => a.name === 'secrets:new' && !('value' in a) && H.box.sets.at(-1) === 'secrets' && (shut = true); // the settings are saved, what was beside them is still there
  await start();
  await vi.waitFor(() => expect(shut).toBe(true));
  H.cut = null;
  away(false);
  expect(all(await start())).toEqual(EACH);
});

it('keys left over from a start that was closed before its settings were saved do not come back later', async () => {
  H.box.file.set('secrets:new', { by: 'ocm_secrets_v1', text: '{"providers":{},"civitaiKey":"old"}' });
  await besideThem();
  const s = await start();
  expect([...all(s), s.civitaiKey || '']).toEqual([...EACH, '']);
});

it('a restore that did not fit, while older keys wait to be put together', async () => {
  away(true);
  const s = await start();
  await S.saveSettings({ ...s, elevenKey: 'typed' });
  away(false);
  H.hidden = true;
  await start();
  H.full = 9;
  await expect(S.saveRestoredSettings({ apiKey: 'other', providers: [] }, 'replace')).rejects.toThrow('quota');
  H.full = 0;
  H.hidden = false;
  expect(all(await start())).toEqual(['top', 'typed', ['key-a', 'key-b']]);
});
