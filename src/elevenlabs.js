// ElevenLabs as a voice engine (decision 587): online voices, with the user's own API key. Only the words to be said go
// to api.elevenlabs.io, and only when this engine is picked. The audio is kept while the app is open, so hearing the
// same words again costs nothing.
import { Capacitor, CapacitorHttp } from '@capacitor/core';
import { b64FromBytes as b64, bytesFromB64 } from './bytes64.js';

export const ELEVEN = 'elevenlabs';
export const ELEVEN_LABEL = 'ElevenLabs (online, your own key)';
export const ELEVEN_MODEL = 'eleven_flash_v2_5';
/** Shown until the account's own list is read. [id, name] */
export const ELEVEN_MODELS = [
  ['eleven_flash_v2_5', 'Flash v2.5 – quick, for conversations'],
  ['eleven_multilingual_v2', 'Multilingual v2 – steady'],
  ['eleven_v3', 'v3 – expressive'],
  ['eleven_v4', 'v4 – the most expressive'],
];
const API = 'https://api.elevenlabs.io';
const PIECE = 2400; // well under every model's limit; the first words come sooner too

let conf = () => ({});
/** fn() → { key, model }: read at each call, so a changed key counts at once. */
export const setElevenConfig = (fn) => (conf = fn);
export const elevenReady = () => !!conf().key;
/** An ElevenLabs voice id – not the name of one of the phone's voices. */
export const isElevenVoice = (v) => /^[A-Za-z0-9]{16,40}$/.test(String(v || ''));

const unB64 = (s) => bytesFromB64(String(s).replace(/^data:[^,]*,/, ''));
/**
 * One request. json: a body to POST; form: [{ name, value } | { name, file: Uint8Array, as: its name, type }] as a form with files;
 * bytes: a sound comes back; wait: ms an answer may take. → what came back; throws what went wrong, in words.
 */
export async function elevenAsk(path, { json = null, form = null, bytes = false, method = json || form ? 'POST' : 'GET', wait = 60000 } = {}) {
  const { key } = conf();
  if (!key) throw new Error('Add your ElevenLabs API key in Settings › Voice');
  const headers = { 'xi-api-key': key, ...(json ? { 'Content-Type': 'application/json' } : {}) };
  let status;
  let data;
  try {
    if (Capacitor.isNativePlatform()) {
      const parts = form?.map((f) => (f.file ? { key: f.name, value: b64(f.file), type: 'base64File', fileName: String(f.as || 'sound').replace(/[^\w.-]+/g, '_'), contentType: f.type || 'application/octet-stream' } : { key: f.name, value: String(f.value), type: 'string' }));
      const r = await CapacitorHttp.request({ method, url: API + path, headers: { ...headers, ...(form ? { 'Content-Type': 'multipart/form-data' } : {}) }, ...(json ? { data: json } : {}), ...(form ? { data: parts, dataType: 'formData' } : {}), responseType: bytes ? 'blob' : 'text', connectTimeout: 15000, readTimeout: wait });
      status = r.status;
      data = r.data;
      if (bytes && status === 200) data = unB64(data);
      else if (bytes && typeof data === 'string' && !/^\s*\{/.test(data)) {
        try {
          data = new TextDecoder().decode(unB64(data)); // an error's text, read as a file like the audio would be
        } catch {
          /* not base64: as it is */
        }
      }
    } else {
      const body = form && new FormData();
      for (const f of form || []) f.file ? body.append(f.name, new Blob([f.file], { type: f.type || 'application/octet-stream' }), f.as || 'sound') : body.append(f.name, String(f.value));
      const r = await fetch(API + path, { method, headers, ...(json ? { body: JSON.stringify(json) } : form ? { body } : {}) });
      status = r.status;
      data = bytes && r.ok ? new Uint8Array(await r.arrayBuffer()) : await r.text();
    }
  } catch {
    throw new Error('ElevenLabs could not be reached');
  }
  if (status >= 200 && status < 300) return bytes ? data : typeof data === 'string' ? JSON.parse(data) : data;
  throw new Error(elevenError(status, data));
}
/** What went wrong, in words: their errors come in three shapes. */
export function elevenError(status, body) {
  let d = body;
  try {
    if (typeof d === 'string') d = JSON.parse(d);
  } catch {
    d = {};
  }
  d = d?.detail ?? d;
  const code = `${d?.code || ''} ${d?.status || ''}`;
  const said = typeof d === 'string' ? d : Array.isArray(d) ? d[0]?.msg : d?.message;
  if (/quota|insufficient_credits/.test(code) || (status === 402 && !said)) return 'ElevenLabs: your credits are used up';
  if (/missing_permissions/.test(code)) return `ElevenLabs: this API key may not do that (${String(said || '').slice(0, 120)})`;
  if (status === 401) return 'ElevenLabs did not accept the API key';
  if (status === 429) return 'ElevenLabs is busy – too many requests at once';
  if (status === 404 && (!said || /voice/i.test(`${code} ${said}`))) return 'ElevenLabs does not know this voice any more – pick another';
  if (status === 413) return 'ElevenLabs: the file is too large';
  return `ElevenLabs: ${String(said || `error ${status}`).slice(0, 200)}`;
}

/** A file ElevenLabs gave an address for: read without the key, which is not for whoever keeps it. */
export async function elevenFile(url, { bytes = true } = {}) {
  if (!/^https:\/\//.test(url)) throw new Error('ElevenLabs gave no address for the file');
  if (Capacitor.isNativePlatform()) {
    const r = await CapacitorHttp.request({ method: 'GET', url, responseType: bytes ? 'blob' : 'text', connectTimeout: 15000, readTimeout: 300000 });
    if (r.status < 200 || r.status >= 300) throw new Error(`The file could not be fetched (error ${r.status})`);
    return bytes ? bytesFromB64(r.data) : String(r.data);
  }
  const r = await fetch(url);
  if (!r.ok) throw new Error(`The file could not be fetched (error ${r.status})`);
  return bytes ? new Uint8Array(await r.arrayBuffer()) : r.text();
}
const ask = elevenAsk;
let voicesOf = { key: '', list: null };
/** A voice was made, added or deleted: the list is read again. */
export const elevenVoicesChanged = () => (voicesOf = { key: '', list: null });
/** → [{ name: id, label, lang, network }] in the shape of the phone's voices. */
export async function elevenVoices() {
  const { key } = conf();
  if (key && voicesOf.key === key && voicesOf.list) return voicesOf.list;
  const out = [];
  let next = '';
  for (let page = 0; page < 5; page++) {
    const r = await ask(`/v2/voices?page_size=100${next ? `&next_page_token=${encodeURIComponent(next)}` : ''}`);
    for (const v of r.voices || []) {
      const about = [v.labels?.gender, v.labels?.accent, v.category === 'cloned' || v.category === 'professional' ? 'cloned' : ''].filter(Boolean).join(', ');
      out.push({ name: v.voice_id, label: v.name + (about ? ` (${about})` : ''), lang: '', network: true, called: v.name, category: v.category || '', preview: v.preview_url || '' });
    }
    next = r.has_more ? r.next_page_token : '';
    if (!next) break;
  }
  voicesOf = { key, list: out };
  return out;
}
export const elevenModelList = async () => (await ask('/v1/models')).filter((m) => m.can_do_text_to_speech);
export const elevenModels = async () => (await elevenModelList()).map((m) => [m.model_id, m.name]);
/** The account: { character_count, character_limit, tier… }, or null when the key may not read it. */
export const elevenAccount = () => ask('/v1/user/subscription').catch(() => null);
/** → "1,200 of 10,000 credits used", or '' when the key may not read it. */
export async function elevenUsage(u = null) {
  u ||= await elevenAccount();
  return u?.character_limit ? `${u.character_count.toLocaleString('en-US')} of ${u.character_limit.toLocaleString('en-US')} credits used` : '';
}

/** Long words in pieces that end at a sentence. */
export function speechPieces(text, max = PIECE) {
  const out = [];
  let rest = String(text || '').trim();
  while (rest.length > max) {
    const head = rest.slice(0, max);
    const at = Math.max(...['. ', '! ', '? ', '… ', '\n', '。', '！', '？'].map((x) => head.lastIndexOf(x)));
    const cut = at > max / 3 ? at + 1 : Math.max(head.lastIndexOf(' '), 0) || max;
    out.push(rest.slice(0, cut).trim());
    rest = rest.slice(cut).trim();
  }
  if (rest) out.push(rest);
  return out;
}

const kept = new Map(); // voice|model|words → Promise<Uint8Array>, the last ones
/** The words as MP3 bytes. `before` / `after`: the words around a piece, so the tone carries on. */
export function elevenAudio(text, voice, { before = '', after = '' } = {}) {
  const model = conf().model || ELEVEN_MODEL;
  const id = `${voice}|${model}|${text}`;
  let p = kept.get(id);
  kept.delete(id);
  if (!p) {
    const near = /v3|v4/.test(model) ? {} : { ...(before ? { previous_text: before.slice(-300) } : {}), ...(after ? { next_text: after.slice(0, 300) } : {}) };
    p = ask(`/v1/text-to-speech/${encodeURIComponent(voice)}?output_format=mp3_44100_128`, { bytes: true, json: { text, model_id: model, ...near } });
    p.catch(() => kept.delete(id));
  }
  kept.set(id, p);
  // decision 613: a reply in several voices is made of many short pieces; hearing it again must not be charged again
  if (kept.size > 80) kept.delete(kept.keys().next().value);
  return p;
}
/** The voice to use when none is picked: the account's first. */
export const elevenVoiceOr = async (voice) => (isElevenVoice(voice) ? voice : (await elevenVoices())[0]?.name || Promise.reject(new Error('ElevenLabs: this account has no voices yet')));

/**
 * Say it: the next piece is made while one plays. onEnd('done' | 'stopped'). → stop()
 * onHeld(): Android stopped the sound (a call, another player, the headphones pulled out); onBack(): and lets it play on.
 * onLast(): its last piece plays.
 * Rejects (through onFail) when the first piece cannot be made; later failures end it as 'error'.
 */
export function elevenSpeak(text, { voice, rate = 1, onEnd, onFail, onHeld, onBack, onLast }) {
  let audio = null;
  let on = true;
  let started = false;
  const finish = (how) => {
    if (!on) return;
    on = false;
    audio?.pause();
    if (audio?.src) URL.revokeObjectURL(audio.src);
    onEnd(how);
  };
  (async () => {
    const pieces = speechPieces(text);
    const v = await elevenVoiceOr(voice);
    const get = (i) => (i < pieces.length ? elevenAudio(pieces[i], v, { before: pieces[i - 1], after: pieces[i + 1] }) : null);
    for (let i = 0; i < pieces.length && on; i++) {
      const bytes = await get(i);
      if (!on) return;
      get(i + 1)?.catch(() => {}); // made meanwhile; a failure is met when its turn comes
      if (audio?.src) URL.revokeObjectURL(audio.src);
      audio = new Audio(URL.createObjectURL(new Blob([bytes], { type: 'audio/mpeg' })));
      audio.playbackRate = rate; // their own speed setting would make (and charge) the words again
      await new Promise((res, rej) => {
        audio.onended = res;
        audio.onerror = () => rej(new Error('ElevenLabs: the sound could not be played'));
        let held = false;
        audio.onpause = () => {
          if (!on) return res();
          if (audio.ended) return; // it pauses at its end too
          held = true;
          onHeld?.();
        };
        audio.onplaying = () => {
          if (held && on) onBack?.();
          held = false;
        };
        audio.play().then(() => {
          started = true;
          if (on && i === pieces.length - 1) onLast?.();
        }, rej);
      });
    }
    finish('done');
  })().catch((e) => {
    if (!on) return;
    if (!started) {
      on = false;
      return onFail(e);
    }
    finish('error');
  });
  return () => finish('stopped');
}
