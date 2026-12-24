// Another phone's image engine over the Wi-Fi (decision 322). Lending: the Models sheet's "Lend this phone's image
// engine" – off until started, never kept on over a restart, a new pairing code each time. Using: the Image tab's
// "📡 Another phone" – the address and the code the lending phone shows, kept for the Wi-Fi they were given on.
import { Capacitor, registerPlugin } from '@capacitor/core';
import { $, state, toast } from './core.js';
import { openSheet } from './chatlist.js';
import { saveSettings } from '../store.js';
import { lanIp, netKey, netName, sameNet } from '../lan.js';
import { cleanLanRequest, LAN_PORT, lanUseNow, offerOf, showCode, typedCode } from '../lanengine.js';

const native = Capacitor.isNativePlatform();
const Lan = globalThis.__ocmLanEngine || (native ? registerPlugin('LanEngine') : null);
const Phone = globalThis.__ocmPhone || (native ? registerPlugin('Phone') : null);
const od = () => (state.settings.ondevice ||= { installed: {} });

let ctx = { makeImage: null, offered: () => [], busy: () => '', changed: () => {} };
let lending = null; // { address, port, code, timer }
let job = null; // the picture being made for the other phone: { rid, abort }

async function rawNet() {
  const P = globalThis.__ocmLanNet ? { lanNet: globalThis.__ocmLanNet } : Phone;
  if (!P?.lanNet) return null;
  return P.lanNet().catch(() => null);
}
const netNow = async () => netKey(await rawNet());

// ---------- lending ----------

function paintLend() {
  $('#od-lend-off').hidden = !!lending;
  $('#od-lend-on').hidden = !lending;
  if (!lending) return;
  $('#od-lend-addr').textContent = lending.port === LAN_PORT ? lending.address : `${lending.address}:${lending.port}`;
  $('#od-lend-code').textContent = showCode(lending.code);
}

const lendStatus = (t) => ($('#od-lend-status').textContent = t);

async function startLending() {
  const models = ctx.offered();
  if (!models.length) return toast('Download an image model first – there is nothing to lend yet');
  const raw = await rawNet();
  const now = netKey(raw);
  const self = now?.self && lanIp(now.self);
  // a private address on mobile data or a VPN is not a Wi-Fi to lend on (decision 322 review)
  if (!self || !['wifi', 'ethernet'].includes(raw?.transport)) return toast('Join a Wi-Fi first: lending works on a private Wi-Fi network only');
  const ok = confirm(
    `Lend this phone's image engine on ${netName(now)}?\n\n` +
      '• Any phone on this Wi-Fi that has the code shown next can make pictures with the image models on this phone. It cannot see your chats, files or pictures, or change anything.\n' +
      '• The prompts and pictures go over the Wi-Fi without encryption: others on this Wi-Fi could read them.\n' +
      '• This phone does the work: it gets warm and uses battery, and your own pictures wait while it draws.\n' +
      '• It stays on while the app is open on screen, and stops when you press Stop, leave the app, leave this Wi-Fi, after two hours with no picture asked for, or after 10 wrong codes.',
  );
  if (!ok) return;
  try {
    await Lan.offer({ models: offerOf(models) });
    const r = await Lan.serve({ address: self });
    lending = { ...r, net: now };
    lendStatus('Waiting for the other phone…');
    // leaving the Wi-Fi stops it (the address the server listens on may stay a while after)
    lending.timer = setInterval(async () => {
      const n = await netNow();
      if (lending && (n?.self !== lending.address || !sameNet(lending.net, n))) stopLending('This phone left the Wi-Fi – lending stopped');
    }, 30000);
  } catch (e) {
    toast(`Could not start: ${e?.message || e}`);
  }
  paintLend();
}

function stopLending(why = '') {
  if (lending?.timer) clearInterval(lending.timer);
  lending = null;
  job?.abort.abort();
  Lan?.unserve().catch(() => {});
  paintLend();
  if (why) toast(why, 5000);
}

async function onRequest(e) {
  const rid = e?.rid;
  const reply = (o) => Lan.reply({ rid, ...o }).catch(() => {});
  if (!lending) return reply({ error: 'lending is off' });
  const c = cleanLanRequest(e?.request, ctx.offered().map((m) => m.id));
  if (!c.ok) return reply({ error: c.why });
  const why = ctx.busy();
  if (why) return reply({ error: `the other phone is busy: ${why}` });
  const abort = new AbortController();
  job = { rid, abort };
  lendStatus(`Making a picture for ${e.from}…`);
  try {
    const r = await ctx.makeImage({
      ...c.ask,
      forOther: true,
      signal: abort.signal,
      onProgress: (p) => p && p.step && Lan.progress({ rid, step: p.step, total: p.total }).catch(() => {}),
    });
    // what was used here (the heat may have cut the steps; a size it cannot make is its own)
    reply({ png: r.b64, width: r.width, height: r.height, seed: r.seed, ms: r.ms || r.seconds * 1000, model: r.model, where: r.where, steps: r.steps, cfg: r.cfg, sampler: r.sampler || '' });
    lendStatus(`Made a picture for ${e.from} (${r.model}, ${r.seconds} s). Waiting for the next…`);
  } catch (err) {
    // the reason, without this phone's file paths
    reply({ error: String(err?.message || err).replace(/\/[\w./-]+/g, '…').slice(0, 300) });
    lendStatus(`A picture for ${e.from} did not finish: ${err?.message || err}`);
  } finally {
    if (job?.rid === rid) job = null;
  }
}

// ---------- using another phone ----------

/** The other phone, when the user chose it and it can be used on this network now. */
export async function lanEngineNow() {
  const use = od().lanUse;
  if (!use || od().image?.engine !== 'lan') return null;
  const ok = lanUseNow(use, await netNow());
  return ok.ok ? use : null;
}

/** The other phone's models the user may pick (ids it offered), or [] when it is not chosen. */
export const lanOffered = () => (od().image?.engine === 'lan' && od().lanUse?.models) || [];

let asking = null; // { id }

/** A picture made on the other phone: → what it sent back (png, width, height, seed, ms, model, where). */
export async function makeOnOther(use, request, { onProgress, signal } = {}) {
  const id = `l${Date.now()}`;
  const sub = await Lan.addListener('remoteProgress', (p) => p.id === id && onProgress?.(p));
  const stop = () => Lan.cancel({ id, host: use.host, port: use.port, code: use.code }).catch(() => {});
  signal?.addEventListener?.('abort', stop);
  asking = { id, use };
  try {
    return await Lan.generate({ id, host: use.host, port: use.port, code: use.code, request });
  } finally {
    asking = null;
    signal?.removeEventListener?.('abort', stop);
    sub?.remove?.();
  }
}

/** Stop pressed in the Image tab: the picture on the other phone stops too. */
export function cancelOther() {
  if (asking) Lan.cancel({ id: asking.id, host: asking.use.host, port: asking.use.port, code: asking.use.code }).catch(() => {});
}

function paintUse() {
  const use = od().lanUse;
  $('#odl-saved').hidden = !use;
  if (use) $('#odl-saved-what').textContent = `${use.host}${use.port === LAN_PORT ? '' : `:${use.port}`} on ${netName(use.net)} · ${use.models.length} model${use.models.length === 1 ? '' : 's'}`;
}

function openUse() {
  const use = od().lanUse;
  $('#odl-host').value = use?.host || '';
  $('#odl-code').value = '';
  $('#odl-msg').textContent = '';
  paintUse();
  openSheet('#od-lan-sheet', true);
}

let asked = 0; // which try to connect is the last one
async function connect() {
  const raw = $('#odl-host').value.trim();
  const [h, p] = raw.split(':');
  const host = lanIp(h);
  const port = p ? Number(p) : LAN_PORT;
  const code = typedCode($('#odl-code').value);
  const msg = (t) => ($('#odl-msg').textContent = t);
  if (!host) return msg('Type the address the other phone shows, like 192.168.1.20 – an address on your Wi-Fi, not a name.');
  if (!(port >= 1 && port <= 65535)) return msg('That port is not right.');
  if (code.length < 10) return msg('Type the 10-letter code the other phone shows.');
  const now = await netNow();
  if (!now) return msg('This phone is not on a Wi-Fi.');
  msg('Asking the other phone…');
  $('#odl-go').disabled = true;
  const mine = ++asked;
  try {
    const r = await Lan.info({ host, port, code });
    if (mine !== asked) return; // "Forget it" was tapped meanwhile (decision 650)
    const models = (Array.isArray(r?.models) ? r.models.slice(0, 50) : []).filter((m) => typeof m?.id === 'string').map((m) => ({ id: m.id.slice(0, 80), name: String(m.name || m.id).slice(0, 80) }));
    if (!models.length) return msg('The other phone has no image model to lend.');
    od().lanUse = { host, port, code, net: now, models, at: Date.now() };
    od().image = { ...(od().image || {}), engine: 'lan' };
    saveSettings(state.settings);
    paintUse();
    msg(`Connected: ${models.map((m) => m.name).join(', ')}.`);
    toast('Pictures are made on the other phone now – change it under the prompt', 4000);
    ctx.changed();
  } catch (e) {
    msg(`Could not connect: ${e?.message || e}`);
  } finally {
    $('#odl-go').disabled = false;
  }
}

function forget() {
  asked++;
  delete od().lanUse;
  od().image = { ...(od().image || {}), engine: 'phone' };
  saveSettings(state.settings);
  paintUse();
  ctx.changed();
  toast('Forgotten – pictures are made on this phone');
}

/** The Image tab's "Made on" choice: shown once another phone was connected. */
export function paintEngineChoice() {
  const use = od().lanUse;
  const sel = $('#od-engine');
  sel.hidden = !use;
  if (!use) return;
  sel.replaceChildren(new Option('Made on this phone', 'phone'), new Option(`Made on the other phone (${use.host})`, 'lan'));
  sel.value = od().image?.engine === 'lan' ? 'lan' : 'phone';
}

/** Wired once from the Models sheet: makeImage for the lending side, the models it offers, what keeps it busy. */
export function wireLanEngine(c) {
  ctx = { ...ctx, ...c };
  const ok = !!Lan;
  $('#od-lend').hidden = !ok;
  $('#od-lan-use').hidden = !ok;
  if (!ok) return;
  $('#od-lend-start').onclick = startLending;
  $('#od-lend-stop').onclick = () => stopLending();
  $('#od-lan-use').onclick = openUse;
  $('#odl-go').onclick = connect;
  $('#odl-forget').onclick = forget;
  $('#od-engine').onchange = (e) => {
    od().image = { ...(od().image || {}), engine: e.target.value };
    saveSettings(state.settings);
    ctx.changed();
  };
  Lan.addListener('lanRequest', onRequest);
  Lan.addListener('lanCancel', (e) => job && (!e?.rid || e.rid === job.rid) && job.abort.abort());
  Lan.addListener('lanStopped', (e) => {
    job?.abort.abort(); // the picture for the other phone stops too
    if (!lending) return;
    if (lending.timer) clearInterval(lending.timer);
    lending = null;
    paintLend();
    toast(`Lending stopped: ${e?.why || 'it was turned off'}`, 6000);
  });
  // a server left from before a reload of this screen is not shown as off while it still answers
  Lan.unserve().catch(() => {});
  paintLend();
  // the code and address are only good while this screen's app is open (decision 322)
  addEventListener('pagehide', () => lending && Lan.unserve().catch(() => {}));
}
