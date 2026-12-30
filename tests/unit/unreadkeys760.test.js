// Decision 760, reviewed: settings that cannot be read, on a phone, where the keys are kept apart from them (Android Keystore).
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import './helpers/fakeidb.js';

const H = vi.hoisted(() => ({ keys: new Map(), fail: 0, full: 0 }));
vi.mock('@capacitor/core', async (orig) => {
  const real = await orig();
  const store = { get: async ({ name }) => ({ value: H.keys.get(name) ?? null }), set: async ({ name, value }) => void (value == null ? H.keys.delete(name) : H.keys.set(name, value)) };
  return { ...real, Capacitor: { ...real.Capacitor, isNativePlatform: () => true, getPlatform: () => 'web', isPluginAvailable: () => false }, registerPlugin: (n) => (n === 'SecureStore' ? store : new Proxy({}, { get: () => async () => ({}) })) };
});
const m = new Map();
const open = indexedDB.open;
let S, proto, was;
const page = async () => {
  vi.resetModules();
  S = await import('../../src/store.js');
};
beforeEach(async () => {
  H.fail = H.full = 0;
  H.keys.clear();
  m.clear();
  globalThis.localStorage = { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => void m.set(k, String(v)), removeItem: (k) => void m.delete(k) };
  await page();
  await S.initSettings();
  const d = await new Promise((res) => ((q) => (q.onsuccess = () => res(q.result)))(open('chronicle')));
  proto = Object.getPrototypeOf(d.transaction('kv').objectStore('kv'));
  was = { get: proto.get, put: proto.put };
  proto.get = function (k) {
    if (k !== 'settings' || H.fail <= 0) return was.get.call(this, k);
    H.fail--;
    const q = { error: new DOMException('Failed to read large IndexedDB value', 'DataError') };
    setTimeout(() => q.onerror?.());
    return q;
  };
  proto.put = function (v, k) {
    if (k === 'settings' && H.full-- > 0) throw new Error('quota full');
    return was.put.call(this, v, k);
  };
  await S.saveRestoredSettings({ apiKey: 'good', providers: [{ id: 'a', name: 'desk', apiKey: 'key-a' }] });
  await page();
});
afterEach(() => Object.assign(proto, was));

it('the keys of the old settings stay, and come back with them; those of a new endpoint too', async () => {
  H.fail = 1e9;
  const s = await S.initSettings();
  await S.saveSettings(s); // (the app itself, at once)
  await S.saveSettings({ ...s, providers: [{ id: 'b', name: 'new', apiKey: 'key-b' }] });
  expect(JSON.parse(H.keys.get('secrets')).providers).toEqual({ a: 'key-a' });
  H.fail = 0;
  await page();
  const now = await S.initSettings();
  expect([now.apiKey, now.providers.map((p) => p.apiKey)]).toEqual(['good', ['key-a', 'key-b']]);
  await vi.waitFor(() => expect(H.keys.has('secrets:new')).toBe(false));
  await page();
  expect((await S.initSettings()).providers.map((p) => p.apiKey)).toEqual(['key-a', 'key-b']);
}, 20000);
it('a restore that did not fit leaves the old settings their keys', async () => {
  H.fail = 1e9;
  await S.initSettings();
  H.full = 9;
  await expect(S.saveRestoredSettings({ apiKey: 'other', providers: [] }, 'replace')).rejects.toThrow('quota');
  H.fail = 0;
  await page();
  const now = await S.initSettings();
  expect([now.apiKey, now.providers[0].apiKey]).toEqual(['good', 'key-a']);
}, 20000);
