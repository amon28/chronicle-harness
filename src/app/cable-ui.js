// 🔌 The USB cable to a computer (decision 693): told by Android when it is plugged in or pulled, the paired computers are
// looked for on it, the first pairing is confirmed here, and – only when switched on – the phone's internet is shared.
import { Capacitor, registerPlugin } from '@capacitor/core';
import { $, hooks, state, toast } from './core.js';
import { httpRequest } from '../api.js';
import { pcCall } from '../pcfiles.js';
import { lookAgain, onAnew, onWay, pairOverCable, parseCableOffer, canSign, sendTo, usbIs, usbNow, wayOf, wayTo } from '../pccable.js';

const Cable = globalThis.__ocmCable || (Capacitor.isNativePlatform() ? registerPlugin('Cable') : null);
const http = (...a) => (globalThis.__ocmPcHttp || httpRequest)(...a);
const paired = () => (state.settings.pcFiles || []).filter((p) => p?.url && p.secret); // the paused ones too: they are told to stop sharing
const SHARE = 'pcf-share'; // of this phone only: not in the settings, so not in a backup

const relay = { port: 0, on: false, why: '', stopped: '', ending: false, waiting: false };
const wants = () => localStorage.getItem(SHARE) === '1';

// ---- mobile data (decision 702): counted from switching on until switching off, by the relay itself
const LIMIT = 'pcf-share-limit'; // MB; 0 = no limit
const USED = 'pcf-share-used'; // { id, used, near }: the count goes on when the app is started again
const MB = 1e6; // as Android and the carriers count
const limitMb = () => {
  const v = localStorage.getItem(LIMIT);
  return v == null || !/^\d{1,7}$/.test(v) ? 500 : Number(v);
};
const readCount = () => {
  try {
    const d = JSON.parse(localStorage.getItem(USED) || 'null');
    if (d?.id) return { id: String(d.id), used: Number(d.used) || 0, near: Number(d.near) || 0 };
  } catch {
    /* a new count */
  }
  return null;
};
let data = readCount() || { id: `s${Date.now()}`, used: 0, near: 0 };
let onMobile = false;
const keepCount = (more) => {
  data = { ...data, ...more };
  localStorage.setItem(USED, JSON.stringify(data));
};
const mb = (n) => (n < 10 * MB ? (n / MB).toFixed(1) : Math.round(n / MB).toLocaleString('en-US'));
const ofLimit = () => (limitMb() ? `of ${limitMb().toLocaleString('en-US')} MB` : 'no limit set');
/** What the relay counted. */
async function count() {
  const info = await Cable.relayInfo().catch(() => null);
  if (!info) return null;
  onMobile = !!info.mobile;
  if (info.session === data.id && info.used > data.used) keepCount({ used: info.used });
  hooks.refreshWork?.();
  return info;
}
/** The line of the "Sharing internet over the cable" notification. */
hooks.relayNote = () => (relay.waiting ? 'Waiting for the computer on the cable' : onMobile || data.used ? `Mobile data used: ${mb(data.used)} MB${limitMb() ? ` ${ofLimit()}` : ''}${onMobile ? '' : ' (now on Wi-Fi, not counted)'}` : '');
async function dataSaid(e) {
  if (e?.session !== data.id || !wants()) return; // of a count that is over
  keepCount({ used: Math.max(data.used, e.used || 0) });
  if (!e.full) {
    if (data.near === limitMb()) return; // said before the app was started again
    keepCount({ near: limitMb() });
    const t = `Sharing over the cable used ${mb(data.used)} ${ofLimit()} of mobile data. It stops at the limit.`;
    hooks.notifyNow?.({ id: 'cable-data', kind: 'cable', title: 'Most of the mobile data limit is used', body: `${t} You can change it in Connections › Files on my PC.`, uri: 'chronicle://open' });
    if (!document.hidden) toast(t, 6000);
    return void hooks.refreshWork?.();
  }
  relay.stopped = `Stopped: ${mb(data.used)} MB of mobile data used, the limit is ${limitMb().toLocaleString('en-US')} MB. Switch it on again to start a new count.`;
  await share(false);
  hooks.notifyNow?.({ id: 'cable-data', kind: 'cable', title: 'Sharing over the cable stopped: mobile data limit', body: `${mb(data.used)} MB used, the limit is ${limitMb().toLocaleString('en-US')} MB. The computer was told, so it uses its own connection again.`, uri: 'chronicle://open' });
  if (!document.hidden) toast('Sharing over the cable stopped: the mobile data limit is reached', 6000);
}

// ---- plugged in, pulled out

let round = 0;
/** After a change: adb needs a moment, and a computer that wakes up a longer one. Then each request looks by itself. */
async function lookFor() {
  const mine = ++round;
  for (const wait of [0, 700, 1500, 3000, 5000, 8000, 15000, 30000]) {
    await new Promise((ok) => setTimeout(ok, wait * (globalThis.__ocmCablePace ?? 1)));
    const u = usbNow();
    if (mine !== round || (!u.connected && !u.nets.length)) return;
    await Promise.all(paired().map((p) => wayTo(http, p, true).catch(() => null)));
    if (mine !== round) return;
    say();
    if (paired().length && paired().every((p) => wayOf(p))) return;
  }
}

function usb(s) {
  const scan = async (ports) => (await Cable.scan({ ports })).found || [];
  if (!usbIs({ connected: s?.connected, nets: s?.nets || [], scan }, paired())) return;
  if (s?.connected || s?.nets?.length) lookFor();
  else round++;
  syncRelay();
  say();
  hooks.pcRender?.();
}

function say() {
  const box = $('#pcf-cable');
  if (!box) return;
  const u = usbNow();
  const here = paired().filter((p) => wayOf(p));
  const weak = paired().filter((p) => !canSign(p));
  box.hidden = !u.connected && !u.nets.length;
  box.textContent = here.length
    ? `🔌 Connected by cable: ${here.map((p) => p.name).join(', ')}`
    : `🔌 A USB cable is in, but no computer you connected answers on it. On the computer: pc-files.py --cable-check says why${paired().length ? '' : ', and --pair-cable asks here whether to connect it'}.${weak.length ? ` ${weak.map((p) => p.name).join(', ')}: the secret is too short for the cable (16 characters or more).` : ''}`;
}

onWay((pc, way) => {
  const mine = paired().find((p) => p.id === pc.id);
  missed.delete(pc.id);
  if (mine && way?.kind === 'cable') {
    toast(`🔌 Connected by cable: ${mine.name}`);
    syncRelay().then(() => announce(mine));
  } else syncRelay();
  say();
  hooks.pcRender?.();
  if (way) setTimeout(() => hooks.pcBackupLook?.(), 3000); // a backup that waits for this computer (decision 737)
});

/** Tells the computer on which port it was found, and whether this phone shares its internet. */
const asked = new Map(); // computer → what it does with the phone's internet ('' = not asked for)
const told = new Map(); // computer → the message under way: one after the other, so the newest word is the last it hears
const inTurn = (p, f) => {
  const next = (told.get(p.id) || Promise.resolve()).then(f);
  told.set(p.id, next);
  return next;
};
const mayUse = (p) => (p.enabled === false || relay.ending ? 0 : relay.port);
const announce = (p) =>
  inTurn(p, async () => {
    const way = wayOf(p);
    if (way?.kind !== 'cable') return;
    try {
      const r = await pcCall(p, '/cable', { on: way.port, relay: mayUse(p) }, { timeoutMs: 15000 });
      asked.set(p.id, r.internet || '');
    } catch {
      /* it answers the next request, or not */
    }
    shareWords();
  });
onAnew((pc) => {
  const mine = paired().find((p) => p.id === pc.id);
  if (mine) announce(mine);
});

// pc-files may be started again while nothing is asked of it. The new one does not know that this phone shares, and its
// port on the cable is the old one, so nothing here changes either (decision 696): while sharing is on it is told again and again.
const BEAT_MS = 10000;
let beating = 0;
let inBeat = false;
/** One round for each computer that may use the internet; a computer that is not found any more is looked for. */
async function beat() {
  if (inBeat) return;
  inBeat = true;
  const list = wants() && !relay.ending && usbNow().connected ? paired().filter((p) => p.enabled !== false) : [];
  await Promise.all(list.map((p) => inTurn(p, () => still(p)).catch(() => {})));
  if (relay.port) await count();
  inBeat = false;
  beatSoon();
}
function beatSoon() {
  clearTimeout(beating);
  if (inBeat || !Cable || !wants() || !usbNow().connected) return;
  const found = paired().some((p) => p.enabled !== false && wayOf(p)?.kind === 'cable');
  beating = setTimeout(beat, BEAT_MS * (found ? 1 : 3) * (globalThis.__ocmCablePace ?? 1));
}
async function still(p) {
  const way = wayOf(p);
  if (way?.kind === 'cable') {
    if (!mayUse(p)) return;
    // not through pcCall: a computer that is slow for a moment must not lose the cable, and its open connections, for it
    const r = await sendTo(http, p, way.url, '/cable', JSON.stringify({ on: way.port, relay: mayUse(p) }), { timeoutMs: 5000, signal: way.ctrl.signal }).catch(() => null);
    if (r?.status === 200) {
      const was = asked.get(p.id);
      asked.set(p.id, JSON.parse(r.body || '{}').internet || '');
      if (was !== asked.get(p.id)) shareWords();
      return;
    }
  }
  await lookAgain(http, p); // found at another port: onWay above tells it
}

// ---- sharing the phone's internet

let queue = Promise.resolve();
/** The relay runs while it is switched on and a computer is on the cable. */
const syncRelay = () => (queue = queue.then(syncNow, syncNow));
async function syncNow() {
  if (!Cable) return;
  const on = wants() ? paired().filter((p) => p.enabled !== false && wayOf(p)?.kind === 'cable') : [];
  const was = relay.port;
  let held;
  if (on.length && !was) {
    // Android keeps the app going while it shares. In the background it may refuse: the app would be frozen, and the
    // computer left with a way that leads nowhere
    hooks.localWork?.('relay', 1);
    held = !document.hidden || !hooks.workHeld || (await hooks.workHeld());
  }
  if (on.length && held === false) relay.why = 'Android does not let the app begin this in the background. Open the app, or tap the Quick Settings tile.';
  else if (on.length) {
    try {
      const r = await Cable.relay({ keys: on.map((p) => p.secret), session: data.id, used: data.used, limit: limitMb() * MB });
      relay.port = r.port;
      if (r.used > data.used) keepCount({ used: r.used }); // what the phone kept of it, when the app was ended
      relay.why = '';
    } catch (e) {
      relay.port = 0;
      relay.why = e?.message || String(e);
    }
  } else if (relay.port) {
    relay.port = 0;
    asked.clear();
    await Cable.relayStop().catch(() => {});
    await count(); // the last of it
  }
  beatSoon();
  if (relay.port && !was) await count(); // the notification says it from the start
  // pc-files is gone for a moment, the cable is still in: the protection stays, since in the background Android may not give it again
  const waited = relay.waiting;
  relay.waiting = !relay.port && held !== false && (!!was || waited) && wants() && usbNow().connected && paired().some((p) => p.enabled !== false);
  if (relay.waiting) hooks.refreshWork?.();
  else if (!relay.port && (was || waited || on.length)) hooks.localWork?.('relay', 0);
  shareWords();
}
let ticking = 0;
async function shareWords() {
  tile();
  const box = $('#pcf-share-state');
  if (!box) return;
  box.hidden = !wants() && !relay.stopped;
  clearTimeout(ticking);
  if (!wants()) return void (box.textContent = relay.stopped);
  if (!relay.port) return void (box.textContent = relay.why ? `Not shared: ${relay.why}` : 'Shared as soon as a connected computer is on the cable.');
  const users = paired().filter((p) => asked.get(p.id));
  const info = await count();
  if (!relay.port) return;
  box.textContent = users.length
    ? `Sharing with ${users.map((p) => p.name).join(', ')}: ${info?.passed || 0} connections, ${((info?.bytes || 0) / MB).toFixed(1)} MB${onMobile || data.used ? `; mobile data since you switched it on: ${mb(data.used)} MB (${ofLimit()})` : ''}${info?.refused ? `, ${info.refused} refused (private addresses)` : ''}.`
    : 'Ready. The computer does not use it: start pc-files.py there with --cable-internet, or --windows-proxy.';
  if ($('#pcf-box')?.open && document.querySelector('#settings-sheet.open')) ticking = setTimeout(shareWords, 3000);
}
let turns = Promise.resolve();
/** The switch, the tile, the notification's Stop and the limit: one after the other, and the newest word is the one that stays. */
function share(on) {
  if (on && !wants()) {
    data = { id: `s${Date.now()}`, used: 0, near: 0 };
    keepCount();
  }
  if (on) {
    relay.stopped = '';
    localStorage.setItem(SHARE, '1');
  } else localStorage.removeItem(SHARE);
  if ($('#pcf-share')) $('#pcf-share').checked = on;
  return (turns = turns.then(() => wants() === on && turn(on)).catch(() => {}));
}
async function turn(on) {
  const were = paired().filter((p) => wayOf(p)?.kind === 'cable');
  if (!on && relay.port) {
    relay.ending = true; // the computer first: it puts its own proxy setting back before the relay is gone
    // one that does not answer is not waited for: it sees that the relay is gone, and does the same
    await Promise.race([Promise.all(were.map(announce)), new Promise((ok) => setTimeout(ok, globalThis.__ocmCableOffMs ?? 4000))]);
  }
  await syncRelay();
  relay.ending = false;
  if (on) were.forEach(announce);
}
/** A computer was paused, switched on again or removed: the relay takes only the others. */
hooks.cableChanged = async () => {
  await Promise.all(paired().map(announce)); // a paused one first puts its proxy setting back
  await syncRelay();
  await Promise.all(paired().map(announce));
  say();
};
hooks.stopRelay = () => (relay.port || relay.waiting) && share(false); // Stop in the notification

// ---- the quick-settings tile (decision 701): the same switch

let tileSaid = '';
const missed = new Set(); // computers that did not answer when the panel was opened. Their way stays: a request may be under way on it
/** What the tile shows: shared, or not, or that no computer answers on the cable. */
function tile(again = false) {
  if (!Cable?.tile) return;
  const now = { on: !!relay.port, computer: paired().some((p) => p.enabled !== false && wayOf(p)?.kind === 'cable' && !missed.has(p.id)) };
  const sig = JSON.stringify(now);
  if (!again && sig === tileSaid) return;
  tileSaid = sig;
  Cable.tile(now).catch(() => {});
}
async function tileWord(what) {
  if (what === 'look') {
    usb(await Cable.state().catch(() => ({})));
    tile(true); // what is known, at once
    // while it shares, beat() looks; else a computer may have come or gone without a word
    const there = async (p) => !!((await lookAgain(http, p).catch(() => null)) || (await lookAgain(http, p).catch(() => null)));
    if (!relay.port) await Promise.all(paired().map(async (p) => ((await there(p)) ? missed.delete(p.id) : missed.add(p.id))));
    return tile(true);
  }
  if (what === 'wanted') return document.hidden ? undefined : tileWanted();
  if (what === 'on-began') hooks.workBegan?.();
  tile(true); // heard
  await share(what !== 'off');
  if (what === 'on-began' && !relay.port) hooks.localWork?.('relay', 0); // nothing to keep going
  tile(true);
}
/** It was tapped while the app was not there (or Android did not let it work in the background): the app is open now. */
async function tileWanted() {
  if ((await Cable.tileWanted?.().catch(() => null))?.on) await share(true);
}
if ($('#pcf-tile')) {
  $('#pcf-tile').hidden = !Cable?.addTile;
  $('#pcf-tile').onclick = async () => {
    const r = await Cable.addTile().catch(() => null);
    if (r?.added) toast('Added: swipe down from the top and tap “Share internet over the cable”.', 5000);
    else if (r?.byHand) toast('Swipe down from the top twice, tap the pencil (edit), and drag “Share internet over the cable” up.', 8000);
  };
}
if ($('#pcf-limit')) {
  $('#pcf-limit').value = limitMb();
  $('#pcf-limit').onchange = () => {
    const v = $('#pcf-limit').value.trim();
    if (/^\d{1,7}$/.test(v)) localStorage.setItem(LIMIT, String(Number(v)));
    $('#pcf-limit').value = limitMb();
    syncRelay(); // a running one gets it at once
  };
}
if ($('#pcf-share')) {
  $('#pcf-share').checked = wants();
  $('#pcf-share').onchange = () => share($('#pcf-share').checked);
}

// ---- the first pairing: the computer on the cable asks (through adb), the person here says yes or no

hooks.pcOffer = (url) => {
  const offer = parseCableOffer(url);
  if (!offer) return false;
  (async () => {
    // any app can send such a link: without a computer on the cable there is nothing to ask about
    if (Cable) usb(await Cable.state().catch(() => ({})));
    if (!usbNow().connected) return toast('A computer asked to be connected over the cable, but no cable is plugged in');
    const name = offer.name || 'a computer';
    if (!confirm(`Connect Chronicle to the computer "${name}" on the USB cable? Its files (and, if it allows it, commands) become available to the assistant.\n\nOnly say yes when this is the computer your phone is plugged into and pc-files.py was started there just now.`)) return;
    document.querySelector('#open-settings')?.click();
    document.querySelector('.set-item[data-page="connect"]')?.click();
    try {
      await hooks.pcPairLink(await pairOverCable(http, offer), { asked: false });
      await syncRelay();
      await Promise.all(paired().map(announce));
      say();
    } catch (e) {
      toast(`Not connected: ${e?.message || e}`);
    }
  })();
  return true;
};

hooks.cableWords = () => (say(), shareWords());
hooks.cableLook = async () => {
  if (Cable) usb(await Cable.state().catch(() => ({})));
  if (paired().some((p) => !wayOf(p))) lookFor(); // ends at once without a cable
  beat();
  say();
  shareWords();
};
if (Cable) {
  Cable.addListener('usb', usb);
  Cable.addListener('relayData', dataSaid);
  Cable.addListener('tile', (e) => tileWord(e?.what));
  Cable.addListener('relayEnded', (e) => {
    relay.port = 0;
    relay.why = `it stopped (${e?.why || 'an error'})`;
    hooks.localWork?.('relay', 0);
    toast('Sharing internet over the cable stopped');
    shareWords();
  });
  // the page may be new while the relay of the one before still runs
  Cable.relayStop().catch(() => {});
  Cable.state().then(usb, () => {}).then(() => (tile(), tileWanted()));
  document.addEventListener('visibilitychange', () => !document.hidden && (Cable.state().then(usb, () => {}), beat(), wants() && !relay.port && syncRelay(), tileWanted()));
}
