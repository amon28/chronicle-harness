import { test, expect } from './helpers.js';

// The USB cable to a computer (decision 693) as the app shows it. Android's side (the "Cable" plugin) and the computer
// are stand-ins in the page; pc-files.py itself, adb's stand-in and the signatures are tested in tests/unit/pccable.test.js.

const SECRET = 'the-secret-of-the-laptop';
const world = ({ secret: first }) => {
  const enc = new TextEncoder();
  const hex = (b) => [...new Uint8Array(b)].map((x) => x.toString(16).padStart(2, '0')).join('');
  const raw = async (key, parts) => crypto.subtle.sign('HMAC', await crypto.subtle.importKey('raw', enc.encode(key), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']), enc.encode(parts.join('\n')));
  const mac = async (key, ...parts) => hex(await raw(key, parts));
  const sha = async (t) => hex(await crypto.subtle.digest('SHA-256', enc.encode(t)));
  const w = (globalThis.__w = {
    calls: [],
    cable: false,
    wifi: true,
    usb: { connected: false, nets: [] },
    on: {},
    relay: 0,
    stops: 0,
    internet: 'windows',
    key: 'a'.repeat(32),
    run: '1.x', // this run's session: another one after pc-files was started again
    port: '8767',
    data: { session: '', used: 0, mobile: false }, // what the relay counted
    order: [],
    tile: null,
    wanted: false,
    heard: null, // what this run was told about the phone's internet
  });
  globalThis.__ocmCablePace = 0.05;
  globalThis.__ocmPcProbeMs = 500;
  globalThis.__ocmPcBackMs = 0;
  globalThis.__ocmCable = {
    addListener: (n, f) => (w.on[n] = f),
    state: async () => w.usb,
    scan: async () => ({ found: [] }),
    relay: async ({ keys, ...o }) => (w.order.push('relay'), (w.keys = keys), (w.asked = o), (w.data.session = o.session), (w.data.used = Math.max(w.data.used, o.used)), (w.relay = 40123), { port: 40123 }),
    relayStop: async () => (w.order.push('stop'), (w.relay = 0), w.stops++),
    tile: async (o) => void (w.tile = o),
    tileWanted: async () => ({ on: w.wanted ? !(w.wanted = false) : false }),
    addTile: async () => ({ added: true }),
    relayInfo: async () => ({
      on: true,
      open: 1,
      passed: 7,
      refused: 2,
      bytes: 3e6,
      log: [],
      ...w.data,
    }),
  };
  globalThis.__ocmPcHttp = async (url, o) => {
    const u = new URL(url);
    const secret = w.hand || first;
    const auth = o.headers.Authorization || '';
    w.calls.push({ url, auth, body: o.body });
    const cable = u.hostname === '127.0.0.1';
    if (cable ? !w.cable || u.port !== w.port || w.down : !w.wifi || w.down) throw new Error('Connection refused');
    if (u.pathname === '/hello')
      return {
        status: 200,
        headers: {},
        body: JSON.stringify({
          app: 'pc-files',
          version: 12,
          s: w.run,
          on: Number(w.port),
          p: await mac(secret, 'pc-files hello 1', u.searchParams.get('c'), w.run, Number(w.port)),
        }),
      };
    const f = Object.fromEntries([...auth.matchAll(/(\w)="([^"]*)"/g)].map((m) => [m[1], m[2]]));
    const key = auth.startsWith('ChroniclePair ') ? w.key : secret;
    if (f.h !== (await mac(key, 'pc-files request 1', f.s, f.n, o.method, u.pathname, f.b, o.headers['X-Request'] || ''))) return { status: 401, headers: {}, body: '{"error":"wrong secret"}' };
    const signed = async (status, body) => ({ status, headers: { 'x-pc-proof': await mac(key, 'pc-files answer 1', f.n, status, await sha(body)) }, body });
    if (f.s !== w.run) return signed(401, '{"error":"ask again","again":true}');
    let j = {
      app: 'pc-files',
      version: 12,
      write: true,
      host: 'laptop',
      folders: [{ name: 'game' }],
    };
    if (u.pathname === '/cable' && w.hang) return new Promise(() => {}); // it is there, and does not answer
    if (u.pathname === '/cable') w.heard = JSON.parse(o.body);
    if (u.pathname === '/cable')
      j = {
        state: 'on',
        internet: JSON.parse(o.body).relay ? w.internet : w.internet && 'on',
      };
    if (u.pathname === '/pair') {
      const b = enc.encode(`chronicle://pc?u=${encodeURIComponent('http://192.168.1.20:8766')}&s=${secret}&n=laptop`);
      for (let i = 0; i * 32 < b.length; i++) {
        const pad = new Uint8Array(await raw(key, ['pc-files pair 1', f.n, i]));
        for (let k = 0; k < 32 && i * 32 + k < b.length; k++) b[i * 32 + k] ^= pad[k];
      }
      j = { x: btoa(String.fromCharCode(...b)) };
    }
    return signed(200, JSON.stringify(j));
  };
  let runs = 1;
  w.restart = (more = {}) => Object.assign(w, { run: `${++runs}.x`, heard: null, down: false, ...more });
  w.plug = (cable, usb = { connected: cable, nets: [] }) => {
    w.cable = cable;
    w.usb = usb;
    w.on.usb(usb);
  };
};
const start = async (app) => {
  await app.addInitScript(world, { secret: SECRET });
  await app.reload();
  await app.waitForSelector('body[data-ready="1"]');
};
const openCard = async (app) => {
  await app.evaluate(() => document.querySelector('#open-settings').click());
  await app.click('.set-item[data-page="connect"]');
  if (!(await app.locator('#pcf-box').evaluate((d) => d.open))) await app.click('#pcf-box > summary');
};

const paired = {
  appSettings: {
    pcFiles: [
      {
        id: 'pc_1',
        name: 'Laptop',
        url: 'http://192.168.1.20:8766',
        secret: SECRET,
        enabled: true,
        folders: ['game'],
        write: true,
      },
    ],
  },
};

test.describe('a computer that is connected already', () => {
  test.use(paired);
  test('plugged in: "Connected by cable" by itself; pulled out: Wi-Fi again; the secret is never sent', async ({ app }) => {
    await start(app);
    await openCard(app);
    await expect(app.locator('#pcf-list')).toContainText('http://192.168.1.20:8766');
    await expect(app.locator('#pcf-cable')).toBeHidden();
    await app.evaluate(() => globalThis.__w.plug(true));
    await expect(app.locator('#toast')).toContainText('Connected by cable: Laptop');
    await expect(app.locator('#pcf-list')).toContainText('🔌 Connected by cable · without it http://192.168.1.20:8766');
    await expect(app.locator('#pcf-cable')).toHaveText('🔌 Connected by cable: Laptop');
    await app.click('#pcf-list button[aria-label="Test the connection"]');
    await expect(app.locator('#pcf-status')).toContainText('✓ Laptop (laptop) shares game');
    expect(await app.evaluate(() => globalThis.__w.calls.at(-1).url)).toBe('http://127.0.0.1:8767/health');
    await app.evaluate(() => globalThis.__w.plug(false));
    await expect(app.locator('#pcf-list')).not.toContainText('Connected by cable');
    await expect(app.locator('#pcf-cable')).toBeHidden();
    await app.click('#pcf-list button[aria-label="Test the connection"]');
    await expect.poll(() => app.evaluate(() => globalThis.__w.calls.at(-1).url)).toBe('http://192.168.1.20:8766/health');
    expect(await app.evaluate(() => JSON.stringify(globalThis.__w.calls))).not.toContain(SECRET);
    // a cable, but nothing of ours on it: says what to do
    await app.evaluate(() => globalThis.__w.plug(false, { connected: true, nets: [] }));
    await expect(app.locator('#pcf-cable')).toContainText('no computer you connected answers on it');
    await expect(app.locator('#pcf-cable')).toContainText('--cable-check');
  });

  test('renamed while it is on the cable: every line says the new name (decision 732)', async ({ app }) => {
    await start(app);
    await openCard(app);
    await app.evaluate(() => globalThis.__w.plug(true));
    await expect(app.locator('#pcf-cable')).toHaveText('🔌 Connected by cable: Laptop');
    await app.click('#pcf-list button[aria-label="Rename"]');
    await app.fill('#text-input', 'Work');
    await app.click('#text-ok');
    await expect(app.locator('#pcf-list')).toContainText('Work');
    await expect(app.locator('#pcf-cable')).toHaveText('🔌 Connected by cable: Work');
  });

  test('a pairing over the cable that gives the address of a computer you have asks before it takes its place', async ({ app }) => {
    await start(app);
    const said = [];
    app.on('dialog', (d) => (said.push(d.message()), said.length === 1 ? d.accept() : d.dismiss()));
    await app.evaluate(() => {
      Object.assign(globalThis.__w, { usb: { connected: true, nets: [] }, cable: true, hand: 'another-secret-somebody-made' });
      globalThis.__ocmDeepLink(`chronicle://pc?cable=8767&k=${'a'.repeat(32)}&n=laptop`);
    });
    await expect.poll(() => said.length).toBe(2);
    expect(said[1]).toContain('Is this the computer you already have as "Laptop" (http://192.168.1.20:8766)?');
    await expect(app.locator('#pcf-list .persona-item')).toHaveCount(2);
  });

  test('sharing the internet: off by default, runs only on the cable and while it is switched on', async ({ app }) => {
    await start(app);
    await openCard(app);
    await expect(app.locator('#pcf-share')).not.toBeChecked();
    await app.evaluate(() => globalThis.__w.plug(true));
    await expect(app.locator('#pcf-cable')).toHaveText('🔌 Connected by cable: Laptop');
    expect(await app.evaluate(() => globalThis.__w.relay)).toBe(0);
    await app.locator('#pcf-share').evaluate((x) => x.click());
    await expect(app.locator('#pcf-share-state')).toContainText('Sharing with Laptop: 7 connections, 3.0 MB, 2 refused');
    const last = () => app.evaluate(() => globalThis.__w.calls.filter((c) => c.url.endsWith('/cable')).at(-1).body);
    expect(JSON.parse(await last())).toEqual({ on: 8767, relay: 40123 });
    expect(await app.evaluate(() => globalThis.__w.keys)).toEqual([SECRET]); // given to the relay in the app itself
    // the computer paused: it may not use it any more; switched on again: it may
    await app.click('#pcf-list button[aria-label="Pause"]');
    await expect.poll(() => app.evaluate(() => globalThis.__w.relay)).toBe(0);
    await expect.poll(async () => JSON.parse(await last()).relay).toBe(0);
    await app.click('#pcf-list button[aria-label="Turn on"]');
    await expect.poll(() => app.evaluate(() => globalThis.__w.relay)).toBe(40123);
    await expect.poll(async () => JSON.parse(await last()).relay).toBe(40123);
    // pulled out: it ends; plugged in again: it is back
    await app.evaluate(() => globalThis.__w.plug(false));
    await expect.poll(() => app.evaluate(() => globalThis.__w.relay)).toBe(0);
    await expect(app.locator('#pcf-share-state')).toHaveText('Shared as soon as a connected computer is on the cable.');
    await app.evaluate(() => globalThis.__w.plug(true));
    await expect.poll(() => app.evaluate(() => globalThis.__w.relay)).toBe(40123);
    // it ended by itself: said
    await app.evaluate(() => globalThis.__w.on.relayEnded({ why: 'Too many open files' }));
    await expect(app.locator('#pcf-share-state')).toContainText('it stopped (Too many open files)');
    // switched off: the computer is told first (it puts its proxy setting back), then the relay ends
    await app.locator('#pcf-share').evaluate((x) => x.click());
    await app.locator('#pcf-share').evaluate((x) => x.click());
    await expect.poll(() => app.evaluate(() => globalThis.__w.relay)).toBe(40123);
    await app.locator('#pcf-share').evaluate((x) => x.click());
    await expect.poll(() => app.evaluate(() => globalThis.__w.relay)).toBe(0);
    expect(JSON.parse(await last()).relay).toBe(0);
    await expect(app.locator('#pcf-share-state')).toBeHidden();
    expect(await app.evaluate(() => localStorage.getItem('pcf-share'))).toBeNull();
  });
});

test.describe('pc-files is started again while the phone shares its internet (decision 696)', () => {
  test.use(paired);
  const heard = (app) => app.evaluate(() => globalThis.__w.heard);
  const sharing = async (app, internet) => {
    await start(app);
    await openCard(app);
    await app.evaluate((internet) => (Object.assign(globalThis.__w, { internet }), globalThis.__w.plug(true)), internet);
    await expect(app.locator('#pcf-cable')).toHaveText('🔌 Connected by cable: Laptop');
    await app.locator('#pcf-share').evaluate((x) => x.click());
    await expect.poll(() => heard(app)).toEqual({ on: 8767, relay: 40123 });
  };

  test('nothing is asked of it meanwhile: the new run is told by itself, and the app says that it is used', async ({ app }) => {
    await sharing(app, ''); // started without --windows-proxy at first
    await expect(app.locator('#pcf-share-state')).toContainText('Ready. The computer does not use it');
    await app.evaluate(() => globalThis.__w.restart({ internet: 'windows' }));
    await expect.poll(() => heard(app)).toEqual({ on: 8767, relay: 40123 });
    await expect(app.locator('#pcf-share-state')).toContainText('Sharing with Laptop');
    expect(await app.evaluate(() => globalThis.__w.stops)).toBe(1); // (the one at the start of the page: the relay went on)
  });

  test('it was gone for a while, and comes back at another port of the phone', async ({ app }) => {
    await sharing(app, 'windows');
    await app.evaluate(() => (globalThis.__w.down = true));
    await app.waitForTimeout(1300); // a round or two without an answer
    await expect(app.locator('#pcf-cable')).toHaveText('🔌 Connected by cable: Laptop');
    await app.evaluate(() => globalThis.__w.restart({ port: '8769' }));
    await expect.poll(() => heard(app)).toEqual({ on: 8769, relay: 40123 });
  });

  test('a request came while it was off, so the app lost it: found again by itself', async ({ app }) => {
    await sharing(app, 'windows');
    await app.evaluate(() => (globalThis.__w.down = true));
    await app.click('#pcf-list button[aria-label="Test the connection"]');
    await expect.poll(() => app.evaluate(() => globalThis.__w.relay)).toBe(0);
    await app.evaluate(() => globalThis.__w.restart());
    await expect.poll(() => heard(app)).toEqual({ on: 8767, relay: 40123 });
    await expect(app.locator('#pcf-share-state')).toContainText('Sharing with Laptop');
  });

  test('switched off or paused: it is told so once, and then nothing more', async ({ app }) => {
    await sharing(app, 'windows');
    const asks = () => app.evaluate(() => globalThis.__w.calls.filter((c) => c.url.endsWith('/cable')).length);
    const quiet = async () => {
      await app.waitForTimeout(300);
      const n = await asks();
      await app.waitForTimeout(1300);
      expect(await asks()).toBe(n);
    };
    await app.locator('#pcf-share').evaluate((x) => x.click());
    await expect.poll(() => heard(app)).toEqual({ on: 8767, relay: 0 });
    await quiet();
    expect((await heard(app)).relay).toBe(0);
    await app.locator('#pcf-share').evaluate((x) => x.click());
    await expect.poll(async () => (await heard(app)).relay).toBe(40123);
    await app.click('#pcf-list button[aria-label="Pause"]');
    await expect.poll(async () => (await heard(app)).relay).toBe(0);
    await quiet();
    expect((await heard(app)).relay).toBe(0);
  });
});

test('the first pairing over the cable: asked on the phone; no keeps nothing, yes connects', async ({ app }) => {
  await start(app);
  const link = `chronicle://pc?cable=8767&k=${'a'.repeat(32)}&n=laptop`;
  await app.evaluate(() => Object.assign(globalThis.__w, { cable: true, wifi: false })); // no Wi-Fi at all
  const said = [];
  let yes = false;
  app.on('dialog', (d) => {
    said.push(d.message());
    return yes ? d.accept() : d.dismiss();
  });
  const open = () => app.evaluate((l) => globalThis.__ocmDeepLink(l), link);
  await open();
  // no cable in this phone: any app could have sent it, nothing is asked
  await expect(app.locator('#toast')).toContainText('no cable is plugged in');
  expect(said).toEqual([]);
  await app.evaluate(() => (globalThis.__w.usb = { connected: true, nets: [] }));
  await open();
  await expect.poll(() => said.length).toBe(1);
  expect(said[0]).toContain('Connect Chronicle to the computer "laptop" on the USB cable?');
  expect(await app.evaluate(() => globalThis.__w.calls.length)).toBe(0); // nothing is asked before the yes
  yes = true;
  await open();
  await expect(app.locator('#toast')).toContainText('laptop');
  await expect(app.locator('#pcf-list')).toContainText('laptop');
  await expect.poll(() => app.evaluate(() => globalThis.__w.calls.some((c) => c.url.endsWith('/cable')))).toBe(true);
  await expect(app.locator('#pcf-list')).toContainText('Connected by cable');
  expect(said).toHaveLength(2);
  const sent = await app.evaluate(() => JSON.stringify(globalThis.__w.calls));
  expect(sent).not.toContain(SECRET);
  expect(sent).not.toContain('a'.repeat(32));
});

// ---- the quick-settings tile (decision 701) and the mobile data limit (decision 702)

const notices = () => {
  globalThis.__works = [];
  globalThis.__notes = [];
  globalThis.__ends = 0;
  globalThis.__ocmKeepAlive = {
    start: async (o) => (globalThis.__works.push(o), { started: true }),
    update: async (o) => (globalThis.__works.push(o), { updated: true }),
    stop: async () => void globalThis.__ends++,
    status: async () => ({ running: true, lastStopAt: 0, startedAt: Date.now(), lastStop: '' }),
    requestPermission: async () => ({ granted: true }),
    notify: async (o) => void globalThis.__notes.push(o),
    clear: async () => {},
    pendingActions: async () => ({ actions: [] }),
    addListener: async (n, f) => ((globalThis.__act = f), { remove() {} }),
  };
};
const W = (app, f, arg) => app.evaluate(f, arg);
const heardRelay = (app) => W(app, () => globalThis.__w.heard?.relay);
const relayOn = (app) => W(app, () => globalThis.__w.relay);

test.describe('the quick-settings tile', () => {
  test.use(paired);
  test('does what the switch does: on, off, and nobody there', async ({ app }) => {
    await app.addInitScript(notices);
    await start(app);
    await openCard(app);
    const tile = () => W(app, () => globalThis.__w.tile);
    await expect.poll(tile).toEqual({ on: false, computer: false });
    await W(app, () => globalThis.__w.plug(true));
    await expect.poll(tile).toEqual({ on: false, computer: true });
    await W(app, () => globalThis.__w.on.tile({ what: 'on-began' }));
    await expect.poll(tile).toEqual({ on: true, computer: true });
    await expect(app.locator('#pcf-share')).toBeChecked();
    expect(await heardRelay(app)).toBe(40123);
    expect(await W(app, () => localStorage.getItem('pcf-share'))).toBe('1');
    expect((await W(app, () => globalThis.__works)).at(-1).title).toBe('Sharing internet over the cable');
    await W(app, () => (globalThis.__w.order.length = 0));
    await W(app, () => globalThis.__w.on.tile({ what: 'off' }));
    await expect.poll(tile).toEqual({ on: false, computer: true });
    await expect(app.locator('#pcf-share')).not.toBeChecked();
    expect(await heardRelay(app)).toBe(0); // the computer first
    expect(await relayOn(app)).toBe(0);
    await expect.poll(() => W(app, () => globalThis.__ends)).toBeGreaterThan(0); // Android's protection ends with it
    await W(app, () => globalThis.__w.plug(false));
    await expect.poll(tile).toEqual({ on: false, computer: false });
  });

  test('the panel is opened: a computer that came or went without a word is seen', async ({ app }) => {
    await start(app);
    await W(app, () => globalThis.__w.plug(true));
    const computer = () => W(app, () => globalThis.__w.tile?.computer);
    await expect.poll(computer).toBe(true);
    await W(app, () => ((globalThis.__w.down = true), globalThis.__w.on.tile({ what: 'look' })));
    await expect.poll(computer).toBe(false);
    await W(app, () => (globalThis.__w.restart(), globalThis.__w.on.tile({ what: 'look' })));
    await expect.poll(computer).toBe(true);
  });

  test('tapped while the app was closed: the tap waits in the app itself, and no link can stand in for it', async ({ app }) => {
    await app.addInitScript(() => (globalThis.__later = () => Object.assign(globalThis.__w, { wanted: true, cable: true, usb: { connected: true, nets: [] } })));
    await start(app);
    for (const u of ['chronicle://cable?on=1', 'chronicle://open?share=1', 'chronicle://open?cable=on', 'chronicle://share']) await W(app, (u) => globalThis.__ocmDeepLink(u), u);
    await app.waitForTimeout(300);
    expect(await W(app, () => localStorage.getItem('pcf-share'))).toBeNull();
    await W(app, () => (globalThis.__later(), document.dispatchEvent(new Event('visibilitychange'))));
    await expect.poll(() => relayOn(app)).toBe(40123);
    await expect.poll(() => heardRelay(app)).toBe(40123);
  });

  test('switched on and off quickly: the last word stays, and nothing is left running', async ({ app }) => {
    await app.addInitScript(notices);
    await start(app);
    await W(app, () => globalThis.__w.plug(true));
    await expect.poll(() => W(app, () => globalThis.__w.tile?.computer)).toBe(true);
    await W(app, () => ['on-began', 'off', 'on', 'off'].forEach((what) => globalThis.__w.on.tile({ what })));
    await app.waitForTimeout(800);
    expect(await relayOn(app)).toBe(0);
    expect(await W(app, () => localStorage.getItem('pcf-share'))).toBeNull();
    expect(await W(app, () => globalThis.__ends)).toBeGreaterThan(0);
    await W(app, () => ['on', 'off', 'on'].forEach((what) => globalThis.__w.on.tile({ what })));
    await expect.poll(() => heardRelay(app)).toBe(40123);
    await app.waitForTimeout(500);
    expect(await relayOn(app)).toBe(40123);
  });
});

test.describe('sharing and Android (reviews of 701)', () => {
  test.use(paired);
  // the app is in the background, and Android does not allow its protection to begin there
  const away = (app) =>
    W(app, () => {
      Object.defineProperty(document, 'hidden', { configurable: true, get: () => true });
      globalThis.__ocmKeepAlive.start = async (o) => (globalThis.__works.push(o), { started: false });
    });
  const begin = async (app) => {
    await app.addInitScript(notices);
    await app.addInitScript(() => (globalThis.__ocmCableOffMs = 300));
    await start(app);
    await openCard(app);
    await W(app, () => globalThis.__w.plug(true));
    await expect(app.locator('#pcf-cable')).toHaveText('🔌 Connected by cable: Laptop');
  };
  const tell = (app, what) => W(app, (what) => globalThis.__w.on.tile({ what }), what);

  test('off is off, also when the computer does not answer', async ({ app }) => {
    await begin(app);
    await W(app, () => (globalThis.__w.hang = true));
    await tell(app, 'on');
    await expect.poll(() => relayOn(app)).toBe(40123);
    await tell(app, 'off');
    await expect.poll(() => relayOn(app), { timeout: 3000 }).toBe(0);
    await expect.poll(() => W(app, () => globalThis.__w.tile)).toEqual({ on: false, computer: true });
  });

  test('plugged in again in the background: not shared without the protection; the app opened: shared', async ({ app }) => {
    await begin(app);
    await tell(app, 'on');
    await expect.poll(() => heardRelay(app)).toBe(40123);
    await W(app, () => globalThis.__w.plug(false));
    await expect.poll(() => relayOn(app)).toBe(0);
    await expect.poll(() => W(app, () => globalThis.__ends)).toBeGreaterThan(0);
    await away(app);
    await W(app, () => ((globalThis.__w.heard = null), globalThis.__w.plug(true)));
    await tell(app, 'look');
    await expect(app.locator('#pcf-share-state')).toContainText('Android does not let the app begin this in the background');
    expect(await relayOn(app)).toBe(0);
    expect(await W(app, () => globalThis.__w.tile)).toEqual({ on: false, computer: true }); // a tap goes the right way
    await W(app, () => {
      delete document.hidden;
      document.dispatchEvent(new Event('visibilitychange'));
    });
    await expect.poll(() => heardRelay(app)).toBe(40123);
  });

  test('pc-files gone for a moment while the app is in the background: the protection stays, and sharing comes back', async ({ app }) => {
    await begin(app);
    await tell(app, 'on');
    await expect.poll(() => heardRelay(app)).toBe(40123);
    const ends = await W(app, () => globalThis.__ends);
    await away(app);
    await W(app, () => (globalThis.__w.down = true));
    await app.click('#pcf-list button[aria-label="Test the connection"]');
    await expect.poll(() => relayOn(app)).toBe(0);
    await expect.poll(() => W(app, () => globalThis.__works.at(-1).text)).toBe('Waiting for the computer on the cable');
    await W(app, () => globalThis.__w.restart());
    await expect.poll(() => heardRelay(app)).toBe(40123);
    expect(await W(app, () => globalThis.__ends)).toBe(ends);
    // lost again, and then pulled out: nothing to wait for
    await W(app, () => (globalThis.__w.down = true));
    await app.click('#pcf-list button[aria-label="Test the connection"]');
    await expect.poll(() => relayOn(app)).toBe(0);
    await W(app, () => globalThis.__w.plug(false));
    await expect.poll(() => W(app, () => globalThis.__ends)).toBeGreaterThan(ends);
  });

  test('the panel is opened while the computer is slow: its cable, and what runs over it, is not cut', async ({ app }) => {
    await begin(app);
    await W(app, () => ((globalThis.__w.down = true), globalThis.__w.on.tile({ what: 'look' })));
    await expect.poll(() => W(app, () => globalThis.__w.tile.computer)).toBe(false);
    await W(app, () => globalThis.__w.on.usb({ connected: true, nets: [] }));
    await expect(app.locator('#pcf-cable')).toHaveText('🔌 Connected by cable: Laptop');
  });
});

test.describe('mobile data', () => {
  test.use(paired);
  const share = async (app) => {
    await app.addInitScript(notices);
    await start(app);
    await openCard(app);
    await W(app, () => globalThis.__w.plug(true));
    await expect(app.locator('#pcf-cable')).toHaveText('🔌 Connected by cable: Laptop');
    await app.locator('#pcf-share').evaluate((x) => x.click());
    await expect.poll(() => heardRelay(app)).toBe(40123);
  };
  const used = (app, mb, mobile = true) => W(app, ([mb, mobile]) => Object.assign(globalThis.__w.data, { used: mb * 1e6, mobile }), [mb, mobile]);
  const data = (app, full, mb, session) => W(app, ([full, used, session]) => globalThis.__w.on.relayData({ full, session: session || globalThis.__w.asked.session, used, limit: 5e8 }), [full, mb * 1e6, session]);
  const line = (app) => W(app, () => globalThis.__works.at(-1)?.text);

  test('the notification says what was used; on Wi-Fi it says nothing of it', async ({ app }) => {
    await share(app);
    expect(await W(app, () => globalThis.__w.asked)).toMatchObject({ used: 0, limit: 5e8 }); // 500 MB unless you say otherwise
    expect(await line(app)).toBe('A computer on the USB cable can use this phone’s internet');
    await used(app, 37);
    await expect.poll(() => line(app)).toBe('Mobile data used: 37 MB of 500 MB');
    await expect(app.locator('#pcf-share-state')).toContainText('mobile data since you switched it on: 37 MB (of 500 MB)');
    await used(app, 37, false);
    await expect.poll(() => line(app)).toBe('Mobile data used: 37 MB of 500 MB (now on Wi-Fi, not counted)');
  });

  test('pulled out: the last of the count is kept; a chat that is writing has it in its notification too', async ({ app }) => {
    await share(app);
    await used(app, 80);
    await W(app, () => globalThis.__w.plug(false));
    await expect.poll(() => W(app, () => JSON.parse(localStorage.getItem('pcf-share-used') || '{}').used)).toBe(8e7);
    await W(app, () => globalThis.__w.plug(true));
    await expect.poll(() => relayOn(app)).toBe(40123);
    await W(app, () => document.querySelectorAll('.sheet.open').forEach((x) => x.classList.remove('open')));
    await W(app, () => (globalThis.__works.length = 0));
    await app.fill('#input', 'hello there');
    await app.click('#send-btn');
    await expect.poll(() => W(app, () => globalThis.__works.map((x) => x.text).join('|'))).toMatch(/is writing… · Sharing internet – Mobile data used: 80 MB of 500 MB/);
  });

  test('told once at 80%; at the limit the computer is told first, then the relay ends', async ({ app }) => {
    await share(app);
    await data(app, false, 401);
    await data(app, false, 402);
    let notes = await W(app, () => globalThis.__notes);
    expect(notes).toHaveLength(1);
    expect(notes[0].body).toContain('used 401 of 500 MB of mobile data');
    expect(await relayOn(app)).toBe(40123);
    await W(app, () => {
      const w = globalThis.__w;
      w.order.length = 0;
      w.calls.length = 0;
      const stop = globalThis.__ocmCable.relayStop;
      globalThis.__ocmCable.relayStop = async () => ((w.heardAtStop = w.heard.relay), stop());
    });
    await data(app, true, 500);
    await expect.poll(() => relayOn(app)).toBe(0);
    expect(await W(app, () => globalThis.__w.heardAtStop)).toBe(0);
    await expect(app.locator('#pcf-share')).not.toBeChecked();
    await expect(app.locator('#pcf-share-state')).toContainText('Stopped: 500 MB of mobile data used');
    notes = await W(app, () => globalThis.__notes);
    expect(notes).toHaveLength(2);
    expect(notes[1].title).toBe('Sharing over the cable stopped: mobile data limit');
    // switched on again: a new count, and a late word of the old one changes nothing
    const old = await W(app, () => globalThis.__w.asked.session);
    await W(app, () => (globalThis.__w.data.used = 0));
    await app.locator('#pcf-share').evaluate((x) => x.click());
    await expect.poll(() => relayOn(app)).toBe(40123);
    expect(await W(app, () => globalThis.__w.asked)).toMatchObject({ used: 0 });
    await data(app, true, 500, old);
    await app.waitForTimeout(400);
    expect(await relayOn(app)).toBe(40123);
  });

  test('the limit is yours, 0 is none, and the count goes on when the app is started again', async ({ app }) => {
    await share(app);
    const set = async (v) => {
      await app.fill('#pcf-limit', v);
      await app.locator('#pcf-limit').blur();
    };
    await set('1200');
    await expect.poll(() => W(app, () => globalThis.__w.asked.limit)).toBe(1.2e9);
    await set('0');
    await expect.poll(() => W(app, () => globalThis.__w.asked.limit)).toBe(0);
    await used(app, 90);
    await expect.poll(() => line(app)).toBe('Mobile data used: 90 MB');
    await set('');
    expect(await app.inputValue('#pcf-limit')).toBe('0'); // nothing typed: as it was
    await set('200');
    await expect.poll(() => W(app, () => JSON.parse(localStorage.getItem('pcf-share-used')).used)).toBe(9e7);
    const session = await W(app, () => globalThis.__w.asked.session);
    await app.reload();
    await app.waitForSelector('body[data-ready="1"]');
    await W(app, () => globalThis.__w.plug(true));
    await expect.poll(() => W(app, () => globalThis.__w.asked)).toEqual({ session, used: 9e7, limit: 2e8 });
  });
});
