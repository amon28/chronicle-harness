// ElevenLabs in the Voice Studio (decision 665): everything its public API lets one's own key do. What a script becomes for
// each model is told here too: v3 and v4 act out marks in brackets themselves, the older models know only a pause.
import { elevenAsk, speechPieces } from './elevenlabs.js';
import { asMarks, marksIn, readTurns } from './voicestudio.js';

/** Models that act on [marks]. */
export const actsMarks = (model) => /^eleven_v[3-9]/.test(model || '');
/** …and that let several people talk in one request. */
const talks = (model) => /^eleven_v[34]$/.test(model || '');
const TALK = 1900; // "2,000 characters for reliable generation"
const TALKERS = 10;
const SAID = { soft: '[softly]', slow: '[slowly]', slowly: '[slowly]', fast: '[quickly]', scared: '[scared]' };

/** A script's text for this model → { cuts: [{ text, pause: ms of real silence after it }], left: [marks it cannot act on] } */
export function forModel(text, model) {
  const tags = actsMarks(model);
  const left = new Set();
  const cuts = [{ text: '', pause: 0 }];
  const s = asMarks(text);
  const add = (t) => {
    // a word with a ^ is leaned on: in capitals, which v3 and v4 follow
    cuts.at(-1).text += t.replace(/[\p{L}\p{M}'’]+(?:[\^ˆ＾][\p{L}\p{M}'’]*)+(?![\p{N}])/gu, (w) => {
      const bare = w.replace(/[\^ˆ＾]/g, '');
      if (!tags) left.add('^');
      return tags ? bare.toUpperCase() : bare;
    });
  };
  let at = 0;
  for (const m of marksIn(s)) {
    if (m.kind === 'words' && (tags || /\d/.test(m.all))) continue; // [door creaks]: v3 and v4 act on any, the others would read it out
    add(s.slice(at, m.index));
    at = m.index + m.all.length;
    if (m.kind === 'pause') {
      if (m.ms > 3000) {
        cuts.at(-1).pause += Math.min(10000, m.ms);
        cuts.push({ text: '', pause: 0 });
      } else cuts.at(-1).text += tags ? (m.ms <= 1000 ? '[short pause]' : '[long pause]') : `<break time="${Math.round(m.ms / 100) / 10}s" />`;
    } else if (tags) cuts.at(-1).text += m.kind === 'end' ? '[neutral]' : SAID[m.name] || m.all;
    else left.add(m.all.replace(/\s+/g, ' '));
  }
  add(s.slice(at));
  // a pause with nothing between it and the next one belongs to the words before
  const out = [];
  for (const c of cuts) {
    const t = c.text.replace(/[ \t]{2,}/g, ' ').trim();
    if (/[\p{L}\p{N}]/u.test(t.replace(/\[[^\]]*\]|<[^>]*>/g, ''))) out.push({ text: t, pause: c.pause });
    else if (out.length) out.at(-1).pause += c.pause;
  }
  return { cuts: out, left: [...left] };
}

/**
 * What is asked for, in order: [{ voice, text } | { inputs: [{ text, voice_id }] }], each with pause: ms of silence after it.
 * cast: name → voice for the people of a script, null when it is not one; max: letters the model takes at once.
 */
export function elevenPlan(text, { voice, model, cast = null, max = 5000 }) {
  const turns = cast ? readTurns(text) : [{ who: '', text }];
  const left = new Set();
  const bits = turns.flatMap((t) => {
    const r = forModel(t.text, model);
    r.left.forEach((x) => left.add(x));
    return r.cuts.map((c) => ({ ...c, voice: (t.who && cast?.[t.who]) || voice }));
  });
  const out = [];
  if (talks(model) && new Set(bits.map((b) => b.voice)).size > 1) {
    let now = null;
    for (const b of bits) {
      for (const text of speechPieces(b.text, TALK)) {
        const fits = now && !now.pause && lettersOf([now]) + text.length <= TALK && new Set([...now.inputs.map((x) => x.voice_id), b.voice]).size <= TALKERS;
        if (!fits) out.push((now = { inputs: [], pause: 0 }));
        now.inputs.push({ text, voice_id: b.voice });
      }
      now.pause = b.pause;
    }
  } else {
    // short requests: one that fails costs little, and Stop saves the rest
    const size = Math.min(max || 5000, 4500);
    for (const b of bits) {
      const pieces = speechPieces(b.text, size);
      pieces.forEach((t, i) => out.push({ voice: b.voice, text: t, pause: i === pieces.length - 1 ? b.pause : 0 }));
    }
  }
  return { plan: out, left: [...left] };
}
export const lettersOf = (plan) => plan.reduce((n, p) => n + (p.inputs ? p.inputs.reduce((k, x) => k + x.text.length, 0) : p.text.length), 0);
/** Credits for one letter, as the account's own list has it; else as their price list has it. */
export const creditsPer = (m, id = '') => m?.model_rates?.character_cost_multiplier ?? (/flash|turbo|conversational/.test(m?.model_id || id) ? 0.5 : 1);

// ---------- the requests ----------
/** What was changed, never the rest: a model that does not know a setting is not sent it. set: { stability, similarity, style, speed, boost } */
export function voiceSettings(set = {}, m = {}) {
  const o = {};
  if (set.stability != null && set.stability !== 0.5) o.stability = actsMarks(m.model_id) ? Math.round(set.stability * 2) / 2 : set.stability; // creative, natural, robust
  if (set.similarity != null && set.similarity !== 0.75) o.similarity_boost = set.similarity;
  if (set.style && m.can_use_style !== false) o.style = set.style;
  if (set.speed && set.speed !== 1) o.speed = set.speed;
  if (set.boost === false && m.can_use_speaker_boost !== false) o.use_speaker_boost = false;
  return o;
}
const FORMATS = [['mp3_44100_128', 'MP3, 128 kbit/s'], ['mp3_44100_192', 'MP3, 192 kbit/s (Creator plan or more)'], ['wav_24000', 'WAV, 24 kHz'], ['wav_44100', 'WAV, 44.1 kHz (Pro plan or more)']];
export const elevenFormats = () => FORMATS;
const q = (o) => {
  const s = new URLSearchParams(Object.entries(o).filter(([, v]) => v != null && v !== '')).toString();
  return s ? `?${s}` : '';
};
const LONG = 300000;
/** One part of a plan → its sound. */
export function elevenPart(p, { model, format, settings = {}, m = {}, seed, language = '', before = '', after = '' }) {
  const o = voiceSettings(settings, { ...m, model_id: model });
  const more = { model_id: model, ...(seed != null ? { seed } : {}), ...(language ? { language_code: language } : {}) };
  if (p.inputs) {
    const s = { ...(o.stability != null ? { stability: o.stability } : {}), ...(o.similarity_boost != null ? { similarity: o.similarity_boost } : {}) };
    return elevenAsk(`/v1/text-to-dialogue${q({ output_format: format })}`, { bytes: true, wait: LONG, json: { inputs: p.inputs, ...more, ...(Object.keys(s).length ? { settings: s } : {}) } });
  }
  const near = actsMarks(model) ? {} : { ...(before ? { previous_text: before.slice(-300) } : {}), ...(after ? { next_text: after.slice(0, 300) } : {}) };
  return elevenAsk(`/v1/text-to-speech/${encodeURIComponent(p.voice)}${q({ output_format: format })}`, { bytes: true, wait: LONG, json: { text: p.text, ...more, ...near, ...(Object.keys(o).length ? { voice_settings: o } : {}) } });
}
/**
 * The parts of scripts that are not finished yet, from the moment they are asked for: paid once, also when Stop came while
 * one was on its way, when the phone was full, or when another script was said in between. most: how many bytes of other
 * scripts than the one being said are kept (an hour of MP3); the oldest go first.
 */
export function paidParts(most = 64 * 1024 * 1024) {
  const kept = new Map(); // what makes the part → { sound: its promise, size: its bytes, 0 until it came, since: when it was asked for, 0 once it came }
  let now = new Set();
  const trim = () => {
    let n = 0;
    for (const [k, x] of [...kept].reverse()) if (!now.has(k) && (n += x.size) > most) kept.delete(k);
  };
  return {
    has: (k) => kept.has(k),
    /** Since when it is on its way; 0: it is there, or was not asked for. */
    since: (k) => kept.get(k)?.since || 0,
    /** keys: the parts of the script that is said now. */
    begin: (keys) => ((now = new Set(keys)), trim()),
    /** The part, asked for with make() when it is not there. */
    get(k, make) {
      if (!kept.has(k)) {
        const x = { sound: make(), size: 0, since: Date.now() };
        kept.set(k, x);
        x.sound.then(
          (b) => ((x.size = b.length), (x.since = 0), trim()),
          () => kept.get(k) === x && kept.delete(k), // also one that fails after Stop: it can be asked for again
        );
      }
      return kept.get(k).sound;
    },
    /** Not to be used again: the script is saved, and its words again are another try. Those of other scripts stay. */
    done: (keys) => keys.forEach((k) => kept.delete(k)),
  };
}
const fileOf = (name, f) => ({ name, file: f.bytes, as: f.name, type: f.type });
/** A recording in another voice. o: { mode, pitch, accent, target, melody, cadence, clean } */
export function changeVoice(file, voice, { mode = 'speech', pitch = 0, accent = 0, target = '', melody = 0, cadence = 0, clean = false, format } = {}) {
  const sings = mode === 'singing';
  const form = [
    fileOf('audio', file),
    { name: 'model_id', value: 'eleven_voice_changer_v2' },
    ...(sings ? [{ name: 'voice_changer_mode', value: 'singing' }] : []),
    ...(clean ? [{ name: 'remove_background_noise', value: true }] : []),
    ...(sings && pitch ? [{ name: 'pitch_shift_semitones', value: pitch }] : []),
    ...(!sings && accent ? [{ name: 'accent_strength', value: accent }, ...(target ? [{ name: 'target_accent', value: target }] : [])] : []),
    ...(!sings && melody ? [{ name: 'melody_strength', value: melody }] : []),
    ...(!sings && cadence ? [{ name: 'cadence_strength', value: cadence }] : []),
  ];
  return elevenAsk(`/v1/voice-changer/${encodeURIComponent(voice)}${q({ output_format: format })}`, { form, bytes: true, wait: LONG });
}
export const ACCENTS = ['american', 'british', 'australian', 'canadian', 'indian', 'nigerian', 'scottish', 'south_african'];
export const soundEffect = (text, { seconds = null, influence = 0.3, loop = false } = {}) =>
  elevenAsk('/v1/sound-generation', { bytes: true, wait: LONG, json: { text, model_id: 'eleven_text_to_sound_v3', prompt_influence: influence, ...(seconds ? { duration_seconds: seconds } : {}), ...(loop ? { loop: true } : {}) } });
export const music = (prompt, { seconds = null, instrumental = false } = {}) =>
  elevenAsk('/v1/music', { bytes: true, wait: 600000, json: { prompt, model_id: 'music_v2_5', ...(seconds ? { music_length_ms: Math.round(seconds * 1000) } : {}), ...(instrumental ? { force_instrumental: true } : {}) } });
export const cleaned = (file) => elevenAsk('/v1/audio-isolation', { bytes: true, wait: LONG, form: [fileOf('audio', file)] });

// voices
export const cloneVoice = (name, files, { clean = false, about = '' } = {}) =>
  elevenAsk('/v1/voices/add', { wait: LONG, form: [{ name: 'name', value: name }, ...files.map((f) => fileOf('files', f)), ...(clean ? [{ name: 'remove_background_noise', value: true }] : []), ...(about ? [{ name: 'description', value: about }] : [])] });
export const deleteVoice = (id) => elevenAsk(`/v1/voices/${encodeURIComponent(id)}`, { method: 'DELETE' });
/** Three tries at a voice that was described → [{ id, sound: base64 MP3 }]. of: a voice to change instead of making a new one. */
export async function designVoice(about, { of = '', text = '' } = {}) {
  const json = { voice_description: about, model_id: 'eleven_ttv_v3', ...(text.length >= 100 ? { text: text.slice(0, 1000) } : { auto_generate_text: true }) };
  const r = await elevenAsk(of ? `/v1/text-to-voice/${encodeURIComponent(of)}/remix` : '/v1/text-to-voice/design', { json, wait: LONG });
  return (r.previews || []).map((p) => ({ id: p.generated_voice_id, sound: p.audio_base_64, type: p.media_type || 'audio/mpeg' }));
}
export const keepVoice = (name, about, id) => elevenAsk('/v1/text-to-voice', { json: { voice_name: name, voice_description: about.slice(0, 1000), generated_voice_id: id } });
export async function voiceLibrary({ search = '', gender = '', language = '', page = 0 } = {}) {
  const r = await elevenAsk(`/v1/shared-voices${q({ page_size: 30, page, search, gender, language, sort: 'trending' })}`);
  return { more: !!r.has_more, voices: (r.voices || []).map((v) => ({ owner: v.public_owner_id, id: v.voice_id, name: v.name, about: [v.gender, v.age, v.accent, v.language, v.use_case].filter(Boolean).join(', ').replace(/_/g, ' '), preview: v.preview_url || '', free: v.free_users_allowed !== false, rate: v.rate || 1 })) };
}
export const addVoice = (v) => elevenAsk(`/v1/voices/add/${encodeURIComponent(v.owner)}/${encodeURIComponent(v.id)}`, { json: { new_name: v.name } });

// what was made before
export async function elevenHistory(after = '') {
  const r = await elevenAsk(`/v1/history${q({ page_size: 30, start_after_history_item_id: after })}`);
  return { more: r.has_more ? r.last_history_item_id : '', items: (r.history || []).map((h) => ({ id: h.history_item_id, at: h.date_unix * 1000, voice: h.voice_name || h.voice_id || '', text: h.text || (h.dialogue || []).map((d) => `${d.voice_name}: ${d.text}`).join('\n') || '' })) };
}
export const historySound = (id) => elevenAsk(`/v1/history/${encodeURIComponent(id)}/audio`, { bytes: true, wait: LONG });

/** What is said in a recording → { text, script: "Speaker 1: …" when several talk, language } */
export async function writtenDown(file, { speakers = true, events = true } = {}) {
  const r = await elevenAsk('/v1/speech-to-text', { wait: 600000, form: [{ name: 'model_id', value: 'scribe_v3' }, fileOf('file', file), { name: 'diarize', value: speakers }, { name: 'tag_audio_events', value: events }] });
  return { text: String(r.text || '').trim(), script: byPerson(r.words || []), language: r.language_code || '' };
}
export function byPerson(words) {
  const people = [...new Set(words.map((w) => w.speaker_id).filter(Boolean))];
  if (people.length < 2) return '';
  const out = [];
  for (const w of words) {
    const who = w.speaker_id || out.at(-1)?.who || people[0];
    if (!out.length || (out.at(-1).who !== who && w.type !== 'spacing')) out.push({ who, text: '' });
    out.at(-1).text += w.text || '';
  }
  return out.map((t) => `Speaker ${people.indexOf(t.who) + 1}: ${t.text.trim()}`).join('\n');
}

// another language
/** As their page on dubbing lists them (2026-12-25). */
export const DUB_TO = "af Afrikaans|ak Akan|sq Albanian|am Amharic|ar Arabic|hy Armenian|as Assamese|az Azerbaijani|eu Basque|be Belarusian|bs Bosnian|bg Bulgarian|my Burmese|yue Cantonese|ca Catalan|ceb Cebuano|zh Chinese|hr Croatian|cs Czech|da Danish|dgo Dogri|nl Dutch|en English|et Estonian|fil Filipino (Tagalog)|fi Finnish|fr French|gl Galician|ka Georgian|de German|el Greek|gu Gujarati|ha Hausa|he Hebrew|hi Hindi|hu Hungarian|is Icelandic|id Indonesian|it Italian|ja Japanese|jv Javanese|kn Kannada|kk Kazakh|ki Kikuyu|rw Kinyarwanda|rn Kirundi|ko Korean|ky Kyrgyz|lv Latvian|lt Lithuanian|lg Luganda|mk Macedonian|ms Malay|ml Malayalam|cmn Mandarin Chinese|mr Marathi|mn Mongolian|ne Nepali|no Norwegian|fa Persian|pl Polish|pt Portuguese|pa Punjabi|ro Romanian|ru Russian|nso Sepedi|st Sesotho|sd Sindhi|sk Slovak|sl Slovenian|es Spanish|su Sundanese|sw Swahili|ss Swati|sv Swedish|tg Tajik|ta Tamil|te Telugu|th Thai|bo Tibetan|ts Tsonga|tn Tswana|tr Turkish|uk Ukrainian|ur Urdu|ug Uyghur|uz Uzbek|ve Venda|vi Vietnamese|war Waray|cy Welsh|wo Wolof|yo Yoruba|zu Zulu".split('|').map((x) => [x.slice(0, x.indexOf(' ')), x.slice(x.indexOf(' ') + 1)]);
export const startDub = (from, to) =>
  elevenAsk('/v1/dubbing/project', { wait: LONG, form: [...(from.url ? [{ name: 'source_url', value: from.url }] : [fileOf('file', from)]), { name: 'target_language', value: to }] });
/** → { done, failed: why, step, sound: address, words: address of the subtitles } */
export async function dubState(id) {
  const p = await elevenAsk(`/v1/dubbing/project/${encodeURIComponent(id)}`);
  if (p.status === 'failed' || p.status === 'rejected') return { failed: p.status === 'rejected' ? 'ElevenLabs does not allow this recording' : p.error?.error || 'ElevenLabs could not read it' };
  const lang = p.language_ids?.[0];
  if (p.status !== 'ready' || !lang) return { step: p.status === 'preparing' ? 'writing down what is said' : 'waiting for its turn' };
  const t = await elevenAsk(`/v1/dubbing/project/${encodeURIComponent(id)}/language/${encodeURIComponent(lang)}`);
  if (t.status === 'failed') return { failed: t.error?.error || 'the other language could not be made' };
  if (!t.outputs?.lossless_audio) return { step: t.status === 'processing' ? 'saying it in the other language' : 'waiting for its turn' };
  return { done: true, sound: t.outputs.lossless_audio, words: t.outputs.subtitles || '' };
}

/** What kind of sound file it is, by its first bytes: 'wav' | 'mp3' | 'flac' | 'ogg' | 'm4a' | '' */
export function soundKind(b) {
  const t = String.fromCharCode(...b.subarray(0, 12));
  if (t.startsWith('RIFF')) return 'wav';
  if (t.startsWith('ID3') || (b[0] === 0xff && (b[1] & 0xe0) === 0xe0)) return 'mp3';
  if (t.startsWith('fLaC')) return 'flac';
  if (t.startsWith('OggS')) return 'ogg';
  return t.slice(4, 8) === 'ftyp' ? 'm4a' : '';
}
