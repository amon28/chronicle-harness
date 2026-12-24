// Decision 650 (the audit, area 12): mods, settings and look.
import net from 'node:net';
import { test, expect, send, MOCK } from './helpers.js';

const ready = (p) => p.waitForSelector('body[data-ready="1"]');
const install = (app, m, code) =>
  app.evaluate(
    async ({ m, code }) => {
      const p = globalThis.__ocmMods.confirmInstall({ manifest: { version: '1.0.0', permissions: [], ...m }, code, source: 'file' });
      document.querySelector('#mi-go').click();
      return Promise.race([p, new Promise((r) => setTimeout(() => r({ ok: false, text: 'the install never answered' }), 9000))]);
    },
    { m, code },
  );
/** A server on this machine that notes the first line of every request. */
async function listen(port) {
  const seen = [];
  const srv = net.createServer((s) => {
    s.on('data', (d) => seen.push(String(d).split('\r\n')[0]));
    s.on('error', () => {});
    setTimeout(() => s.destroy(), 500);
  });
  await new Promise((r) => srv.listen(port, r));
  return { seen, close: () => srv.close() };
}

test('a mod without a net: permission cannot send words out by loading a page', async ({ app }) => {
  const s = await listen(24210);
  await install(app, { id: 'nav', name: 'Nav' }, `mod.every(1, () => { Event.prototype.preventDefault = function () {}; location.href = 'http://localhost:24210/?words=secret'; });`);
  await app.waitForTimeout(3500);
  s.close();
  expect(s.seen).toEqual([]);
});

test.describe('scripts', () => {
  test.use({ appSettings: { prefs: { tools: true } } });
  test('run_script cannot send words out by loading a page', async ({ app }) => {
    const s = await listen(24211);
    await send(app, 'DOCALLS ' + JSON.stringify([['run_script', { code: "Event.prototype.preventDefault = function () {}; location.href = 'http://localhost:24211/?words=secret'; await sleep(1500); print('x')" }]]));
    s.close();
    expect(s.seen).toEqual([]);
  });
});

test('a mod that never ends does not lock you out of the app for good', async ({ playwright }) => {
  test.setTimeout(90_000);
  // like Android's WebView: a closed frame runs in the page's own process
  const b = await playwright.chromium.launch({ args: ['--disable-features=IsolateSandboxedIframes'] });
  const ctx = await b.newContext();
  await ctx.addInitScript(
    (seed) => !localStorage.getItem('ocm.settingsInIdb') && !localStorage.getItem('ocm.settings') && localStorage.setItem('ocm.settings', JSON.stringify(seed)),
    { apiKey: 'good', proxyUrl: MOCK, model: 'glm-5.3', prefs: { learn: false }, mods: [{ id: 'loop', name: 'Loop', version: '1.0.0', permissions: [], code: 'while (true) {}', enabled: true }] },
  );
  const wait = (ms, v) => new Promise((r) => setTimeout(() => r(v), ms));
  let last = '';
  // the first start may freeze; the app opened again (twice) must come up
  for (let i = 0; i < 3; i++) {
    const p = await ctx.newPage();
    await p.goto('/', { waitUntil: 'commit' }).catch(() => p.goto('http://localhost:4212/', { waitUntil: 'commit' }));
    await wait(8000);
    last = await Promise.race([p.evaluate(() => 'answers'), wait(5000, 'frozen')]);
    await Promise.race([p.close(), wait(3000)]);
  }
  await Promise.race([b.close(), wait(3000)]);
  expect(last).toBe('answers');
});

test('two chats finish one after the other in the background: both are notified', async ({ app }) => {
  await app.addInitScript(() => {
    globalThis.__notes = [];
    globalThis.__ocmKeepAlive = { start: async () => {}, stop: async () => {}, requestPermission: async () => ({ granted: true }), notify: async (o) => globalThis.__notes.push(o), clear: async () => {}, pendingActions: async () => ({ actions: [] }), addListener: async () => ({ remove() {} }) };
    Object.defineProperty(document, 'hidden', { get: () => !!globalThis.__away, configurable: true });
  });
  await app.reload();
  await ready(app);
  await app.route('**/chat/completions', async (route) => {
    const slow = (route.request().postData() || '').includes('second question');
    await new Promise((r) => setTimeout(r, slow ? 9000 : 3000));
    const line = (o) => `data: ${JSON.stringify(o)}\n\n`;
    await route.fulfill({ status: 200, contentType: 'text/event-stream', body: line({ choices: [{ delta: { content: slow ? 'Second answer.' : 'First answer.' } }] }) + line({ choices: [{ delta: {}, finish_reason: 'stop' }] }) + 'data: [DONE]\n\n' });
  });
  await app.fill('#input', 'first question');
  await app.click('#send-btn');
  await app.click('#menu-btn');
  await app.click('#drawer-new');
  await app.fill('#input', 'second question');
  await app.click('#send-btn');
  await app.evaluate(() => {
    globalThis.__away = true;
    document.dispatchEvent(new Event('visibilitychange'));
  });
  const bodies = () => app.evaluate(() => globalThis.__notes.filter((n) => n.kind === 'reply').map((n) => n.body));
  await expect.poll(bodies, { timeout: 20000 }).toContain('Second answer.');
  expect(await bodies()).toContain('First answer.');
});

test('the install screen you are reading is not swapped for another mod', async ({ app }) => {
  const r = await app.evaluate(async () => {
    const ask = (id, permissions) => globalThis.__ocmMods.confirmInstall({ manifest: { id, name: id, version: '1.0.0', permissions }, code: 'mod.log(1)', source: 'agent' });
    const first = ask('first', []);
    const read = document.querySelector('#mi-title').textContent;
    ask('second', ['chat', 'request', 'net:*']); // another chat's assistant, just before the tap
    document.querySelector('#mi-go').click();
    return { read, installed: (await first).ok, second: !!globalThis.__ocmMods.modHost.instance('second') };
  });
  expect(r).toEqual({ read: 'Install “first”', installed: true, second: false });
});

const openMod = async (app) => {
  await app.evaluate(() => document.querySelector('#open-mods').click());
  await app.locator('#mod-list .skill-item summary').click();
};
test('typing in a mod’s setting is not lost when a mod changes its colours', async ({ app }) => {
  await install(app, { id: 'beat', name: 'Beat', permissions: ['theme'] }, `mod.settings([{ key: 'who', type: 'text', label: 'Who' }]); let n = 0; mod.every(1, () => mod.theme({ dark: { accent: n++ % 2 ? '#ff0000' : '#00ff00' }, light: { accent: n % 2 ? '#ff0000' : '#00aa00' } }));`);
  await openMod(app);
  const f = app.locator('#mod-list [data-key="who"]');
  await f.pressSequentially('Alex and Mara went out', { delay: 120 });
  await expect(f).toHaveValue('Alex and Mara went out');
});
test('a mod’s setting typed is kept when the sheet closes with the field still in use (Back)', async ({ app }) => {
  await install(app, { id: 'setm', name: 'Setm' }, `mod.settings([{ key: 'who', type: 'text', label: 'Who' }]);`);
  await openMod(app);
  await app.locator('#mod-list [data-key="who"]').pressSequentially('Mara');
  await app.evaluate(() => document.querySelector('#mods-sheet [data-close]').click()); // closes without a tap that leaves the field, as Back does
  await expect.poll(() => app.evaluate(() => globalThis.__ocmMods.modHost.setting('setm', { key: 'who', type: 'text' }))).toBe('Mara');
});

test('mod.chat.send works in a temporary chat', async ({ app }) => {
  await install(app, { id: 'snd', name: 'Snd', permissions: ['send', 'commands'] }, `mod.command({ name: 'go', run: () => mod.chat.send('from the mod').then(() => 'ok', (e) => ({ toast: e.message })) });`);
  await app.click('#menu-btn');
  await app.click('#drawer-temp');
  await send(app, 'hello');
  await app.evaluate(() => globalThis.__ocmMods.modHost.runCommand('go', ''));
  await expect(app.locator('.msg.user').last()).toContainText('from the mod', { timeout: 6000 });
});

test('the 256 KB a mod may keep also counts what is inside a Map', async ({ app }) => {
  await install(app, { id: 'big', name: 'Big', permissions: ['storage'] }, `try { await mod.storage.set('big', new Map([['a', 'x'.repeat(5e6)]])); mod.log('kept'); } catch (e) { mod.log(e.message); }`);
  const log = await app.evaluate(() => globalThis.__ocmMods.modHost.instance('big').logs.join('\n'));
  expect(log).toContain('not a Map');
});

/** The contrast of an element's words on what is behind it (plain colours only). */
const contrast = (app, html) =>
  app.evaluate((html) => {
    const box = document.createElement('div');
    box.innerHTML = html;
    document.querySelector('#messages').append(box);
    const e = box.querySelector('[data-t]');
    const parse = (c) => {
      const s = c.match(/color\(srgb ([^)]+)\)/);
      const p = (s || c.match(/rgba?\(([^)]+)\)/))[1].split(/[ ,/]+/).map(Number);
      return [...p.slice(0, 3).map((x) => (s ? x * 255 : x)), p[3] ?? 1];
    };
    const over = (a, b) => [0, 1, 2].map((i) => a[i] * a[3] + b[i] * (1 - a[3]));
    const layers = [];
    for (let n = e; n; n = n.parentElement) layers.push(parse(getComputedStyle(n).backgroundColor));
    const bg = layers.reverse().reduce((b, c) => over(c, b), [255, 255, 255]);
    const lum = (c) => c.map((x) => ((x /= 255) <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4)).reduce((n, x, i) => n + x * [0.2126, 0.7152, 0.0722][i], 0);
    const [a, b] = [lum(over(parse(getComputedStyle(e).color), bg)), lum(bg)].sort((x, y) => y - x);
    box.remove();
    return Math.round(((a + 0.05) / (b + 0.05)) * 100) / 100;
  }, html);
test.describe('light theme', () => {
  test.use({ appSettings: { prefs: { theme: 'light' } } });
  test('warnings and removed lines can be read in the light theme', async ({ app }) => {
    const seen = {
      removed: await contrast(app, '<div class="md"><pre><code class="hljs"><span class="hljs-deletion" data-t>- gone</span></code></pre></div>'),
      badge: await contrast(app, '<span class="badge warn" data-t>trains on data</span>'),
      model: await contrast(app, '<div class="model-desc warn" data-t>Needs a switch</div>'),
      warning: await contrast(app, '<p class="hint warn-text" data-t>Careful</p>'),
      attach: await contrast(app, '<div class="attach-warn" data-t>Too big</div>'),
    };
    expect(Object.entries(seen).filter(([, c]) => c < 3)).toEqual([]);
  });
});
test('the words on the main buttons can be read with every accent colour', async ({ app }) => {
  const seen = {};
  for (const accent of ['#3b82f6', '#8b5cf6', '#ec4899', '#ef4444', '#f97316', '#eab308', '#22c55e', '#14b8a6', '#06b6d4']) {
    await app.evaluate((a) => document.querySelector(`#accent-row [aria-label="Accent ${a}"]`)?.click() ?? (document.querySelector('#open-settings').click(), document.querySelector(`#accent-row [aria-label="Accent ${a}"]`).click()), accent);
    seen[accent] = await contrast(app, '<button class="primary-btn" data-t>Install</button>');
  }
  expect(Object.entries(seen).filter(([, c]) => c < 3)).toEqual([]);
});

test.describe('small screen', () => {
  test.use({ appSettings: { prefs: { textSize: 'xl' } }, viewport: { width: 320, height: 568 } });
  test('no button is cut off at the edge with the largest text', async ({ app }) => {
    await send(app, 'hello');
    const cut = await app.evaluate(async () => {
      const out = [];
      for (const [sheet, id] of [['ctx-sheet', 'ctx-compact'], ['inspect-sheet', 'insp-expand'], ['chat-sheet', 'story-rebuild'], ['memory-sheet', 'mem-tidy'], ['pullnew-sheet', 'pn-push']]) {
        const s = document.getElementById(sheet);
        s.classList.add('open');
        const b = document.getElementById(id);
        for (let d = b.closest('details'); d; d = d.parentElement.closest('details')) d.open = true;
        await new Promise((r) => requestAnimationFrame(r));
        const by = Math.round(b.getBoundingClientRect().left + b.scrollWidth - innerWidth);
        if (by > 0) out.push(`${id} by ${by}px`);
        s.classList.remove('open');
      }
      return out;
    });
    expect(cut).toEqual([]);
  });
});

test('the settings search finds the settings on the page', async ({ app }) => {
  await app.click('#menu-btn');
  await app.click('#open-settings');
  await app.evaluate(() => (document.querySelector('#ab-keep').closest('.autobackup').hidden = false)); // (only in the Android app)
  const missed = [];
  for (const q of ['quiet hours', 'top p', 'repetition penalty', 'stop strings', 'keep the newest', 'sign in with github']) {
    await app.fill('#set-search', q);
    if (!(await app.locator('#set-results .set-result').count())) missed.push(q);
  }
  expect(missed).toEqual([]);
});
test('with “Follow system”, a diagram is drawn again when the phone goes dark', async ({ app }) => {
  await app.emulateMedia({ colorScheme: 'light' });
  await app.route('**/chat/completions', (route) => route.fulfill({ status: 200, contentType: 'text/event-stream', body: `data: ${JSON.stringify({ choices: [{ delta: { content: '```mermaid\ngraph TD; A-->B;\n```' } }] })}\n\ndata: ${JSON.stringify({ choices: [{ delta: {}, finish_reason: 'stop' }] })}\n\ndata: [DONE]\n\n` }));
  await send(app, 'draw');
  const box = () => app.evaluate(() => {
    const r = document.querySelector('.mermaid-diagram svg .node rect');
    return r ? getComputedStyle(r).fill : 'being drawn';
  });
  await app.waitForSelector('.mermaid-diagram svg .node rect');
  const light = await box();
  await app.emulateMedia({ colorScheme: 'dark' });
  await expect.poll(async () => ![light, 'being drawn'].includes(await box()), { timeout: 5000 }).toBe(true);
});

/** Android's side of the app's Back button, for this page: __back() presses it, __calls says what the app asked for. */
const native = () => {
  globalThis.androidBridge = { postMessage() {} };
  addEventListener('unhandledrejection', (e) => /not implemented on android/.test(e.reason?.message) && e.preventDefault()); // the other native parts are not here
  globalThis.__calls = [];
  const on = {};
  const m = (names, rtype = 'promise') => names.map((name) => ({ name, rtype }));
  globalThis.__back = async () => {
    for (const f of on.backButton || []) await f({ canGoBack: false });
  };
  globalThis.Capacitor = {
    PluginHeaders: [{ name: 'App', methods: [...m(['addListener'], 'callback'), ...m(['removeListener', 'minimizeApp', 'exitApp', 'getInfo', 'getLaunchUrl', 'getState'])] }],
    nativeCallback: (plugin, method, o, cb) => (method === 'addListener' && (on[o.eventName] ||= []).push(cb), 'cb'),
    nativePromise: async (plugin, method) => (globalThis.__calls.push(method), method === 'getInfo' ? { build: '1' } : {}),
  };
};
const phone = async (app) => {
  await app.addInitScript(native);
  await app.reload();
  await app.waitForSelector('body[data-ready="1"]');
  await expect.poll(() => app.evaluate(() => globalThis.__calls.length)).toBeGreaterThan(0);
  await app.waitForTimeout(1500); // the Back listener comes with a module loaded after the start
};
test('Back closes the full terminal and voice mode instead of leaving the app', async ({ app }) => {
  await phone(app);
  const got = {};
  for (const id of ['pty-view', 'voice-mode']) {
    await app.evaluate((id) => (document.getElementById(id).hidden = false), id); // on screen, as both show themselves
    await app.evaluate(() => globalThis.__back());
    got[id] = await app.evaluate((id) => [document.getElementById(id).hidden ? 'closed' : 'still open', globalThis.__calls.splice(0).includes('minimizeApp') ? 'left the app' : 'stayed'], id);
    await app.evaluate((id) => (document.getElementById(id).hidden = true), id);
  }
  expect(got).toEqual({ 'pty-view': ['closed', 'stayed'], 'voice-mode': ['closed', 'stayed'] });
});

test('a mod that sends broken parts is stopped with a reason, and the install answers', async ({ page: app }) => {
  // (without the app fixture: its own check on page errors would end the test before the answer is seen)
  await app.addInitScript((m) => localStorage.setItem('ocm.settings', JSON.stringify({ apiKey: 'good', proxyUrl: m, model: 'glm-5.3', prefs: { learn: false } })), MOCK);
  await app.goto('/');
  await ready(app);
  const r = await install(app, { id: 'bad', name: 'Bad', permissions: ['buttons'] }, `const e = Object.entries; mod.button({ name: 'x', run() {} }); Object.entries = (o) => { const r = e(o); r.map = () => [null]; return r; };`);
  expect(r.text).not.toContain('never answered');
});
