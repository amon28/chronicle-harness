// ElevenLabs as a voice engine (decision 587): online voices, with the user's own API key. Only the words to be said go
// to api.elevenlabs.io, and only when this engine is picked. The audio is kept while the app is open, so hearing the
// same words again costs nothing.
import { Capacitor, CapacitorHttp } from '@capacitor/core';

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

const unB64 = (s) => Uint8Array.from(atob(String(s).replace(/^data:[^,]*,/, '')), (c) => c.charCodeAt(0));
async function ask(path, { json = null, bytes = false } = {}) {
  const { key } = conf();
  if (!key) throw new Error('Add your ElevenLabs API key in Settings › Voice');
  const headers = { 'xi-api-key': key, ...(json ? { 'Content-Type': 'application/json' } : {}) };
  const method = json ? 'POST' : 'GET';
  let status;
  let data;
  try {
    if (Capacitor.isNativePlatform()) {
      const r = await CapacitorHttp.request({ method, url: API + path, headers, ...(json ? { data: json } : {}), responseType: bytes ? 'blob' : 'text', connectTimeout: 15000, readTimeout: 60000 });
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
      const r = await fetch(API + path, { method, headers, ...(json ? { body: JSON.stringify(json) } : {}) });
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
  if (status === 404) return 'ElevenLabs does not know this voice any more – pick another in Settings › Voice';
  return `ElevenLabs: ${String(said || `error ${status}`).slice(0, 200)}`;
}

let voicesOf = { key: '', list: null };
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
      out.push({ name: v.voice_id, label: v.name + (about ? ` (${about})` : ''), lang: '', network: true });
    }
    next = r.has_more ? r.next_page_token : '';
    if (!next) break;
  }
  voicesOf = { key, list: out };
  return out;
}
export const elevenModels = async () => (await ask('/v1/models')).filter((m) => m.can_do_text_to_speech).map((m) => [m.model_id, m.name]);
/** → "1,200 of 10,000 credits used", or '' when the key may not read it. */
export async function elevenUsage() {
  const u = await ask('/v1/user/subscription').catch(() => null);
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
 * onHeld(): Android stopped the sound (a call, another player, the headphones pulled out).
 * Rejects (through onFail) when the first piece cannot be made; later failures end it as 'error'.
 */
export function elevenSpeak(text, { voice, rate = 1, onEnd, onFail, onHeld }) {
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
        audio.onpause = () => (!on ? res() : !audio.ended && onHeld?.()); // it pauses at its end too
        audio.play().then(() => (started = true), rej);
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
