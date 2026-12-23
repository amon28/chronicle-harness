// Decision 605: mods, a restored backup and the model lists of Settings.
import { describe, it, expect, vi, afterEach } from 'vitest';
import { readFileSync } from 'node:fs';
import { ModHost, ModInstance } from '../../src/mods.js';
import { modelRows } from '../../src/memory.js';

afterEach(() => vi.unstubAllGlobals());

describe('mods', () => {
  it('a new status draws the chips only, not the whole Mods screen', () => {
    const did = [];
    const host = new ModHost({ getSettings: () => ({}), save() {}, toast() {}, onChange: () => did.push('all'), onStatus: () => did.push('chips') });
    const inst = new ModInstance({ id: 'x', name: 'X', permissions: [] }, '', host);
    inst.handle({ __mod: inst.token, type: 'status', text: '1' });
    expect(did).toEqual(['chips']);
    expect(inst.status).toBe('1');
  });
  it('net: with capital letters in it works, and only for that host', async () => {
    vi.stubGlobal('fetch', async () => new Response('ok'));
    const inst = new ModInstance({ id: 'x', name: 'X', permissions: ['net:API.Example.com'] }, '', { changed() {} });
    const got = [];
    inst.post = (m) => got.push(m);
    await inst.reply({ type: 'fetch', id: 1, url: 'https://api.example.com/a' });
    await inst.reply({ type: 'fetch', id: 2, url: 'https://example.com/a' });
    expect(got[0]).toMatchObject({ ok: true, value: { status: 200, body: 'ok' } });
    expect(got[1]).toMatchObject({ ok: false, error: expect.stringContaining('may not connect to example.com') });
  });
});

describe("Capacitor's cookies on the phone", () => {
  it('are closed after the plugins are loaded – and Capacitor still calls them this', () => {
    const app = readFileSync('android/app/src/main/java/dev/chronicle/app/MainActivity.java', 'utf8');
    const cap = readFileSync('node_modules/@capacitor/android/capacitor/src/main/java/com/getcapacitor/plugin/CapacitorCookies.java', 'utf8');
    const name = /addJavascriptInterface\(this, "(\w+)"\)/.exec(cap)[1];
    expect(cap).toContain('CookieHandler.setDefault(');
    expect(app).toContain(`removeJavascriptInterface("${name}")`);
    expect(app).toContain('CookieHandler.setDefault(null)');
    expect(app.indexOf('closeCookies();')).toBeGreaterThan(app.indexOf('super.onCreate(savedInstanceState)'));
  });
});

describe('the models a setting offers', () => {
  const models = [{ id: 'a', name: 'A' }];
  it('the chosen one is there also while it is not in the list', () => {
    expect(modelRows(models, 'mine:gone')).toEqual([['a', 'A'], ['mine:gone', 'mine:gone (not available now)']]);
    for (const v of ['', undefined, 'auto', 'chat', 'a', 'agy:default']) expect(modelRows(models, v)).toEqual([['a', 'A']]);
  });
});

describe('a restored backup', () => {
  it('its settings are the last ones saved: the old ones, saved after it, do not come back', async () => {
    const kept = {};
    const t = () => {
      const x = { objectStore: () => ({ put: (v, k) => (kept[k] = v) }) };
      setTimeout(() => x.oncomplete?.(), 1);
      return x;
    };
    vi.stubGlobal('indexedDB', {
      open: () => {
        const r = { result: { transaction: t } };
        setTimeout(() => r.onsuccess(), 1);
        return r;
      },
    });
    const { saveRestoredSettings, saveSettings } = await import('../../src/store.js');
    const old = { personas: ['old'] };
    saveSettings(old);
    const done = saveRestoredSettings({ personas: ['restored'] });
    saveSettings(old); // a mod's storage, while it is being saved
    await done;
    await saveSettings(old); // a model list that came, before the app starts again
    expect(kept.settings).toEqual({ personas: ['restored'] });
  });
});
