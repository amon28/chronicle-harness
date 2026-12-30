// The USB cable to a computer (decision 693): how the phone finds a paired computer on it, and how it talks to one
// without ever sending the secret. scripts/pc-files.py --cable makes itself reachable at 127.0.0.1 here, through adb – but
// another computer's pc-files, or any app on this phone, can listen there too. So the one that answers has to prove first
// that it knows this computer's secret (/hello), every request is signed with the secret instead of carrying it, and
// every answer is signed as well. The same is done at the home network's and Tailscale's address with version 11 and up.
import { sha256Hex } from './hash.js';
import { bytesFromB64 } from './bytes64.js';

export const CABLE_PORTS = [8766, 8767, 8768, 8769, 8770, 8771, 8772, 8773]; // CABLE_PORTS in pc-files.py
export const SHORT_SECRET = 16; // one shorter could be guessed from an answer to /hello: used as before, and not over the cable
const SESSION_MS = 9 * 60000; // pc-files.py keeps one for 10 minutes
const CABLE_MS = 1500;
const LOOK_AGAIN_MS = 10000;

const enc = new TextEncoder();
const hex = (buf) => [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
export const randomHex = (n = 16) => hex(crypto.getRandomValues(new Uint8Array(n)));

async function macBytes(key, parts) {
  const k = await crypto.subtle.importKey('raw', enc.encode(key), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return new Uint8Array(await crypto.subtle.sign('HMAC', k, enc.encode(parts.join('\n'))));
}
/** mac() in pc-files.py and CableRelay.java. */
export const mac = async (key, ...parts) => hex(await macBytes(key, parts));

const own = (pc) => `${pc.id || ''}|${pc.secret}`;
const trim = (u) => u.replace(/\/+$/, '');
export const canSign = (pc) => String(pc.secret || '').length >= SHORT_SECRET;

/**
 * Asks an address who it is. → { s } it proved that it knows this computer's secret · { other: true } a pc-files.py with
 * another secret · { old: true } something that does not know /hello. No answer: throws, as http does.
 */
export async function hello(http, url, pc, timeoutMs, signal) {
  const c = randomHex();
  const r = await http(`${trim(url)}/hello?c=${c}`, { method: 'GET', headers: {}, body: null, timeoutMs, ...(signal ? { signal } : {}) });
  let j = null;
  try {
    j = JSON.parse(r.body || 'null');
  } catch {
    /* not ours */
  }
  if (r.status !== 200 || j?.app !== 'pc-files' || typeof j.s !== 'string') return j?.short === true ? { other: true } : { old: true };
  return j.p === (await mac(pc.secret, 'pc-files hello 1', c, j.s, j.on)) ? { s: j.s, on: j.on } : { other: true };
}

const sessions = new Map(); // computer + address → { s, at }
const plain = new Set(); // addresses with a pc-files.py older than version 11, in this run of the app

export async function signedCall(http, url, key, s, path, { kind = 'Chronicle', body = null, timeoutMs, rid = '', signal } = {}) {
  const method = body == null ? 'GET' : 'POST';
  const n = randomHex();
  const b = body?.post ? body.sha256 : await sha256Hex(body ?? ''); // post: a piece of a file that Android sends (pcsend.js)
  const h = await mac(key, 'pc-files request 1', s, n, method, path, b, rid);
  const r = await http(trim(url) + path, {
    method,
    headers: { Authorization: `${kind} s="${s}",n="${n}",b="${b}",h="${h}"`, 'Content-Type': 'application/json', ...(rid ? { 'X-Request': rid } : {}) },
    body,
    timeoutMs,
    ...(signal ? { signal } : {}),
  });
  const proof = r.headers?.['x-pc-proof'];
  if (r.status === 401 && !proof) return r;
  const sent = (r.body || '').replace(/\n+$/, ''); // the phone's own network code adds line ends (GoStreamPlugin.java: two to a good answer, one to an error); pc-files.py's JSON never ends with one
  if (proof !== (await mac(key, 'pc-files answer 1', n, r.status, await sha256Hex(sent)))) throw Object.assign(new Error('the answer is not from this computer, so it is not used'), { forged: true });
  return { ...r, n };
}

/** One request at one address, signed when the computer can (and then it always has to). */
export async function sendTo(http, pc, url, path, body, { timeoutMs = 30000, rid = '', signal, helloMs = timeoutMs } = {}) {
  const at = `${own(pc)} ${trim(url)}`;
  if (canSign(pc) && !plain.has(at)) {
    const known = sessions.has(at);
    let anew = false;
    for (let again = false; ; again = true) {
      let ses = sessions.get(at);
      if (!ses || Date.now() - ses.at > SESSION_MS || again) {
        // unsent: no answer to this question means that the request itself never went out
        const h = await hello(http, url, pc, Math.min(timeoutMs, helloMs), signal).catch((e) => Promise.reject(Object.assign(e, { unsent: true })));
        if (h.other) return { status: 401, body: '' };
        if (h.old) {
          if (pc.signed || signal) throw Object.assign(new Error('what answers there did not prove that it is this computer, so nothing was sent to it. If you went back to an older pc-files.py on it, update that, or remove the computer here and connect it again'), { unproved: true });
          plain.add(at);
          break;
        }
        ses = { s: h.s, at: Date.now() };
        sessions.set(at, ses);
        anew = known;
        if (!pc.signed) {
          pc.signed = true; // from now on it always has to prove itself: an older answer is not believed any more
          saved?.(pc);
        }
      }
      const r = await signedCall(http, url, pc.secret, ses.s, path, { body, timeoutMs, rid, signal });
      if (r.status === 401 && !again && /"again"/.test(r.body || '')) continue; // it was restarted meanwhile: nothing was done
      // it may be a new run of pc-files, which knows nothing of this phone's internet (a session that only got old is the same to us)
      if (anew && path !== '/cable') renewed?.(pc);
      return r;
    }
  }
  return http(trim(url) + path, {
    method: body == null ? 'GET' : 'POST',
    headers: { Authorization: `Bearer ${pc.secret}`, 'Content-Type': 'application/json', ...(rid ? { 'X-Request': rid } : {}) },
    body,
    timeoutMs,
  });
}

let renewed = null;
/** Called with a computer that had to be asked anew who it is: perhaps it was restarted (cable-ui.js tells it again what it should know). */
export const onAnew = (f) => (renewed = f);

let saved = null;
/** Called with a computer that proved itself for the first time (pcfiles.js: it is saved). */
export const onProved = (f) => (saved = f);

// ---- which computers are on the cable now

const usb = { connected: false, nets: [], scan: null };
const ways = new Map(); // computer → { kind: 'cable' | 'usbnet', url, port, ctrl }
const looks = new Map(); // computer → { at, going }
let told = null;
/** Called with (pc, way or null) when a computer is found on the cable, or is no longer there. */
export const onWay = (f) => (told = f);
export const wayOf = (pc) => ways.get(own(pc)) || null;

function setWay(pc, way) {
  const k = own(pc);
  const was = ways.get(k);
  if (was && way && was.url === way.url) return was;
  was?.ctrl.abort(); // what still waits for the pulled cable ends now, and goes the other way
  if (way) ways.set(k, way);
  else ways.delete(k);
  if (was || way) told?.(pc, way);
  return way;
}
export const dropWay = (pc) => setWay(pc, null);

/** What the phone's USB port says (CablePlugin.java): { connected, nets: ["rndis0 192.168.42.129"] }; scan(ports) → [{ host, port }]. */
export function usbIs({ connected = false, nets = [], scan } = {}, pcs = []) {
  const same = usb.connected === !!connected && String(usb.nets) === String(nets);
  Object.assign(usb, { connected: !!connected, nets: [...nets], ...(scan ? { scan } : {}) });
  if (same) return false;
  looks.clear();
  for (const pc of pcs) {
    const w = wayOf(pc);
    if (w && (w.kind === 'cable' ? !usb.connected : !usb.nets.length)) dropWay(pc);
  }
  return true;
}
export const usbNow = () => ({ connected: usb.connected, nets: [...usb.nets] });

const firstOf = (list) => Promise.any(list).catch(() => null);

async function onCable(http, pc) {
  if (!usb.connected) return null;
  return firstOf(
    CABLE_PORTS.map(async (port) => {
      const url = `http://127.0.0.1:${port}`;
      const h = await hello(http, url, pc, globalThis.__ocmPcCableMs || CABLE_MS);
      // `on` is the port adb holds for it: at any other port an app here passes the computer's proof on, and could read along
      if (!h.s || h.on !== port) throw new Error('another one');
      sessions.set(`${own(pc)} ${url}`, { s: h.s, at: Date.now() });
      return { kind: 'cable', url, port, ctrl: new AbortController() };
    }),
  );
}

const portOf = (u) => {
  try {
    return Number(new URL(u).port) || 80;
  } catch {
    return 0;
  }
};
/** USB tethering is on: a computer that is paired already, on that network only. */
async function onUsbNet(http, pc) {
  if (!usb.nets.length || !usb.scan) return null;
  const ports = [...new Set([pc.url, ...(Array.isArray(pc.urls) ? pc.urls : [])].map(portOf).filter(Boolean))];
  const found = await usb.scan(ports).catch(() => []);
  return firstOf(
    found.map(async ({ host, port }) => {
      const url = `http://${host}:${port}`;
      const h = await hello(http, url, pc, 3000);
      if (!h.s) throw new Error('another one');
      sessions.set(`${own(pc)} ${url}`, { s: h.s, at: Date.now() });
      return { kind: 'usbnet', url, port, ctrl: new AbortController() };
    }),
  );
}

/**
 * The way to a computer over the cable, or null. Looks when nothing is known; not again within 10 s, unless `now`. Looking
 * through a tethering network takes seconds: only `now` waits for that, a request goes on over Wi-Fi meanwhile.
 */
export async function wayTo(http, pc, now = false) {
  const w = wayOf(pc);
  if (w?.kind === 'cable') return w;
  if (!canSign(pc) || (!usb.connected && !usb.nets.length)) return w;
  const k = own(pc);
  const last = looks.get(k);
  if (last?.going) return last.slow && !now ? w : last.going;
  if (last && !now && Date.now() - last.at < LOOK_AGAIN_MS) return w;
  const look = { at: Date.now(), net: last?.net || 0, slow: false };
  look.going = (async () => {
    let got = await onCable(http, pc);
    if (!got && !w && usb.nets.length && (now || Date.now() - look.net > 60000)) {
      look.net = Date.now();
      if (!now) return void setTimeout(() => wayTo(http, pc, true).catch(() => {}), 0); // beside the request, not before it
      look.slow = true;
      got = await onUsbNet(http, pc);
    }
    // pulled out while it was looking: not used
    if (got && !(got.kind === 'cable' ? usb.connected : usb.nets.length)) return null;
    return got ? setWay(pc, got) : wayOf(pc);
  })().finally(() => {
    look.going = null;
    look.at = Date.now();
  });
  looks.set(k, look);
  return look.going;
}

/** Looks for a computer on the cable also when it had a port already: pc-files was started again and got another one, or its way was lost. */
export async function lookAgain(http, pc) {
  if (!canSign(pc) || !usb.connected) return null;
  const got = await onCable(http, pc);
  return got && usb.connected ? setWay(pc, got) : null;
}

/** For tests. */
export function forgetCable() {
  usbIs({});
  Object.assign(usb, { scan: null });
  ways.clear();
  looks.clear();
  sessions.clear();
  plain.clear();
}

// ---- the first pairing over the cable

/** chronicle://pc?cable=<port here>&k=<one-time key>&n=<name>, sent by the computer through adb → { port, key, name }, or null. */
export function parseCableOffer(text) {
  let u;
  try {
    u = new URL(String(text || '').trim());
  } catch {
    return null;
  }
  if (u.protocol !== 'chronicle:' || (u.host || u.pathname.replace(/^\/+/, '')).toLowerCase() !== 'pc') return null;
  const port = Number(u.searchParams.get('cable'));
  const key = u.searchParams.get('k') || '';
  return CABLE_PORTS.includes(port) && /^[0-9a-f]{32}$/.test(key) ? { port, key, name: (u.searchParams.get('n') || '').slice(0, 40) } : null;
}

/** After the user's yes: the computer's pairing link, fetched with the one-time key (it is hidden with it on the way). */
export async function pairOverCable(http, offer) {
  const url = `http://127.0.0.1:${offer.port}`;
  const c = randomHex();
  const r0 = await http(`${url}/hello?c=${c}`, { method: 'GET', headers: {}, body: null, timeoutMs: 15000 });
  const j0 = JSON.parse(r0.body || '{}');
  if (j0.app !== 'pc-files' || typeof j0.s !== 'string') throw new Error('No computer with pc-files.py answers on the cable.');
  const r = await signedCall(http, url, offer.key, j0.s, '/pair', { kind: 'ChroniclePair', body: '{}', timeoutMs: 15000 });
  const j = JSON.parse(r.body || '{}');
  if (r.status === 401) throw new Error('This question from the computer is too old. On the computer, run pc-files.py --pair-cable to be asked again.');
  if (r.status !== 200 || typeof j.x !== 'string') throw new Error(j.error || `The computer answered HTTP ${r.status}`);
  const bytes = bytesFromB64(j.x);
  for (let i = 0; i * 32 < bytes.length; i++) {
    const pad = await macBytes(offer.key, ['pc-files pair 1', r.n, i]);
    for (let k = 0; k < 32 && i * 32 + k < bytes.length; k++) bytes[i * 32 + k] ^= pad[k];
  }
  return new TextDecoder().decode(bytes);
}
