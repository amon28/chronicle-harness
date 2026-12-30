// Decision 760: the settings are in the database but could not be read at the start. The page then has empty ones, and saves
// them in its first moments (the built-in assistants): they went over yours.
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import './helpers/fakeidb.js';

const m = new Map();
const realOpen = indexedDB.open;
let S, failing;
const page = async () => {
  vi.resetModules();
  S = await import('../../src/store.js');
};
beforeEach(async () => {
  m.clear();
  failing = 0;
  globalThis.localStorage = { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => void m.set(k, String(v)), removeItem: (k) => void m.delete(k) };
  // the next `failing` reads of the settings end in an error, as Chromium's do when a file of the database cannot be read
  indexedDB.open = (...a) => {
    const r = realOpen(...a);
    let ok;
    Object.defineProperty(r, 'onsuccess', { set: (fn) => (ok = fn), get: () => () => {
      const d = r.result, tx = d.transaction;
      d.transaction = (...b) => {
        const t = tx.apply(d, b), store = t.objectStore.bind(t);
        t.objectStore = (n) => {
          const s = store(n), get = s.get.bind(s);
          s.get = (k) => {
            if (k !== 'settings' || failing <= 0) return get(k);
            failing--;
            const q = { error: new DOMException('Failed to read large IndexedDB value', 'DataError') };
            setTimeout(() => q.onerror?.());
            return q;
          };
          return s;
        };
        return t;
      };
      ok?.();
    } });
    return r;
  };
  await page();
  await S.initSettings();
  await S.saveSettings({ ...S.loadSettings(), apiKey: 'good', memories: [{ id: 'm', text: 'the lighthouse' }] });
  await page();
});
afterEach(() => (indexedDB.open = realOpen));
const kv = (key) => new Promise((res) => {
  const q = realOpen('chronicle');
  q.onsuccess = () => {
    const g = q.result.transaction('kv').objectStore('kv').get(key);
    g.onsuccess = () => res(g.result);
  };
});
const stored = async () => {
  failing = 0;
  await page();
  return S.initSettings();
};

it('a read that fails once at the start is done again', async () => {
  failing = 1;
  expect((await S.initSettings()).memories?.[0]?.text).toBe('the lighthouse');
  expect(S.settingsWere()).toBe('there');
});
it('settings that could not be read are not written over, also when the page saves its empty ones', async () => {
  failing = 50;
  const s = await S.initSettings();
  expect(S.settingsWere()).toBe('unread');
  let said = null;
  S.setSaveErrorHandler((e) => (said = e));
  failing = 0; // it was for a moment
  await S.saveSettings({ ...s, personas: [{ id: 'default' }] });
  expect(S.settingsKept()).toBe(false);
  expect(said?.unread).toBe(true);
  const now = await stored();
  expect(now.apiKey).toBe('good');
  expect(now.memories?.[0]?.text).toBe('the lighthouse');
});
/** The page as a person uses it while the old settings cannot be read. */
const begun = async () => {
  const s = await S.initSettings();
  await S.saveSettings({ ...s, personas: [{ id: 'default' }] }); // the app's own, at once
  return S.loadSettings();
};
it('settings that cannot be read for long do not stop new ones, and are not written over by them: they come back', async () => {
  failing = 1e9;
  const s = await begun();
  const said = [];
  S.setSaveErrorHandler((e) => said.push(e));
  await S.saveSettings({ ...s, apiKey: 'new', personas: [{ id: 'default' }, { id: 'p1', name: 'Alex' }], prefs: { theme: 'dark' } });
  expect(S.settingsKept()).toBe(true);
  expect(said).toEqual([]);
  // the next start cannot read them either: the new ones are there
  await page();
  let now = await S.initSettings();
  expect([now.apiKey, now.prefs?.theme, now.personas.length]).toEqual(['new', 'dark', 2]);
  await S.saveSettings({ ...now, apiKey: 'newer' });
  expect(S.settingsKept()).toBe(true);
  await page();
  expect((await S.initSettings()).apiKey).toBe('newer');
  // read again: yours, with what you made meanwhile, and without the app's own first ones
  now = await stored();
  expect([now.apiKey, now.memories?.[0]?.text, now.prefs?.theme]).toEqual(['good', 'the lighthouse', undefined]);
  expect(now.personas.map((p) => p.id)).toEqual(['p1']);
  expect(S.settingsBack()).toBe(true);
  // …once: what you delete then stays deleted
  await S.saveSettings({ ...now, personas: [] });
  await vi.waitFor(async () => expect(await kv('settings:new')).toBe(undefined));
  now = await stored();
  expect([now.personas, S.settingsBack()]).toEqual([[], false]);
}, 40000);
it('a database without settings in it is not taken for one that cannot be read', async () => {
  failing = 1e9;
  const s = await S.initSettings();
  await new Promise((res, rej) => {
    const q = realOpen('chronicle');
    q.onsuccess = () => {
      const t = q.result.transaction('kv', 'readwrite');
      t.objectStore('kv').delete('settings');
      t.oncomplete = () => (q.result.close?.(), res());
      t.onerror = rej;
    };
  });
  await S.saveSettings({ ...s, apiKey: 'new' });
  expect(await kv('settings:new')).toBe(undefined);
  expect((await stored()).apiKey).toBe('new');
}, 20000);
it('a restore that begins while the app looks for the old ones is saved', async () => {
  failing = 6; // the start; then the one before the first save waits 0.1 s
  const s = await S.initSettings();
  const first = S.saveSettings({ ...s, personas: [{ id: 'default' }] });
  await new Promise((r) => setTimeout(r, 20));
  await S.saveRestoredSettings({ apiKey: 'from the backup' });
  await first;
  expect((await stored()).apiKey).toBe('from the backup');
}, 20000);
it('a merge into settings that cannot be read does not take their place', async () => {
  failing = 1e9;
  const s = await S.initSettings();
  await S.saveRestoredSettings({ ...s, apiKey: '', memories: [{ id: 'b', text: 'from the backup' }] }, 'merge');
  const now = await stored();
  expect([now.apiKey, now.memories.map((x) => x.id)]).toEqual(['good', ['m', 'b']]);
}, 20000);
it('an old copy from before the database is not put over them', async () => {
  m.set('ocm.settings', JSON.stringify({ apiKey: 'ancient' }));
  failing = 50;
  await S.initSettings();
  expect((await stored()).apiKey).toBe('good');
});
it('a backup put back is saved all the same', async () => {
  failing = 50;
  await S.initSettings();
  failing = 0;
  await S.saveRestoredSettings({ apiKey: 'from the backup' });
  expect((await stored()).apiKey).toBe('from the backup');
});
