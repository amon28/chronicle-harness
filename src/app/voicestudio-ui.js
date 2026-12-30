// Settings › On-device studio › Voice Studio (decision 664): words said by a voice of this phone, cloned ones too, with marks
// for how they are said; each line is kept until it is deleted, and can be saved or shared as a sound file. Or a voice of
// ElevenLabs says it, whose other tools are in elevenstudio-ui.js (decision 665).
import { $, el, hooks, pref, state, toast } from './core.js';
import { openSheet } from './chatlist.js';
import { chooseOne, confirmSheet } from './choose.js';
import { saveBytes, setPref, shareBytes } from './extras.js';
import { pickNeuFiles } from './voice-settings.js';
import { Neu, neuClones, neuParts, NEUTTS_PAGE, neuStatus, neuUsed, NEU_VOICES } from '../neutts.js';
import { MANNERS } from '../neuact.js';
import { readWav } from '../overview.js';
import { stopSpeaking } from '../speech.js';
import { saveSettings, voiceLines } from '../store.js';
import { CLONE_LANGS, fromBase64, wavOf } from '../voiceclone.js';
import { joinParts, lineName, MARKS, plainScript, readScript, readTurns, saidAs, speakersIn } from '../voicestudio.js';
import { unpack } from '../voicemix.js';
import { clock, guessPeaks, guessSeconds, peaksOf } from '../voicetag.js';

const MAX = 5000;
const MAX_ELEVEN = 40000;
const mostNow = () => (byEleven() ? MAX_ELEVEN : MAX);
/** Do ElevenLabs' voices say it, not the phone's? */
export const byEleven = () => $('#vst-by').value === 'eleven';
const STRONG = 1.5;
export const status = (t) => ($('#vst-status').textContent = t);
export const set = () => pref('voiceStudio') || {};
export const keep = (o) => setPref('voiceStudio', { ...set(), ...o });
export const open = () => $('#voice-studio').classList.contains('open');
let lines = []; // the newest first: { id, at, voice, label, text, how, take, seconds, bytes, peaks }
let making = 0; // the one being made, 0: none
let run = 0;
/** One thing is made at a time: a token to ask with, 0 while something else is. `end` always follows. */
export const work = {
  start: () => {
    if (making) return toast('Something else is still being made'), 0;
    making = ++run;
    hooks.localWork?.('studio', 1);
    paint();
    return making;
  },
  on: (id) => making === id && run === id,
  end: (id) => {
    if (making !== id) return;
    making = 0;
    hooks.localWork?.('studio', 0);
    paint();
  },
};

// ---------- the voice ----------
const labelOf = (name) => neuClones().find((v) => v.name === name)?.label || NEU_VOICES.find((v) => v.name === name)?.label.replace(/ \(.*/, '') || '';
function fillVoices(pick) {
  if (byEleven()) return hooks.elevenVoiceList?.(pick);
  const sel = $('#vst-voice');
  const mine = neuClones();
  const group = (label, list) => {
    const g = Object.assign(document.createElement('optgroup'), { label });
    g.append(...list.map((v) => new Option(v.label, v.name)));
    return g;
  };
  sel.replaceChildren(...(mine.length ? [group('Your cloned voices', mine)] : []), ...CLONE_LANGS.map((l) => group(l.name, NEU_VOICES.filter((v) => v.lang === l.code))));
  const all = [...sel.options].map((o) => o.value);
  sel.value = [pick, set().voice, pref('ttsVoice'), mine[0]?.name, all[0]].find((v) => v && all.includes(v));
  voiceNow();
}
/** What this voice can do with the marks, said where it is picked; its tuning is here too, the same as in Settings › Voice. */
function voiceNow() {
  const name = $('#vst-voice').value;
  castNow();
  if (byEleven()) return hooks.tuneBack?.();
  const me = neuClones().find((v) => v.name === name);
  const has = me ? [me.manner, ...me.manners.map((m) => m.manner)].filter(Boolean).map((m) => MANNERS.find(([id]) => id === m)?.[1].split(',')[0].toLowerCase()) : [];
  $('#vst-voice-note').textContent = me
    ? `Recorded: ${[...new Set(has)].join(', ') || 'one manner'}. Feelings sound most real from a recording of their own: 🎙 Clone a voice › Another manner of ${me.label}.`
    : 'This voice has one recording: a feeling changes its melody, pace and pauses. A cloned voice can have a recording for each.';
  hooks.tuneIn?.($('#vst-tune'), name);
}

/** Several people in one script: each name that lines begin with, and its voice. */
const castKey = () => (byEleven() ? 'castEleven' : 'cast');
const peopleNow = () => ($('#vst-people').checked ? speakersIn($('#vst-text').value) : []);
export function castNow() {
  const names = speakersIn($('#vst-text').value);
  $('#vst-people-row').hidden = !names.length;
  const box = $('#vst-cast');
  box.hidden = !names.length || !$('#vst-people').checked;
  if (box.hidden) return;
  const key = `${castKey()} ${$('#vst-voice').options.length} ${names.join('|')}`;
  if (box.dataset.for === key) return;
  box.dataset.for = key;
  const saved = set()[castKey()] || {};
  box.replaceChildren(
    ...names.flatMap((who) => {
      const s = document.createElement('select');
      s.className = 'field';
      s.setAttribute('aria-label', `Voice of ${who}`);
      s.append(new Option('The voice above', ''), ...[...$('#vst-voice').children].map((x) => x.cloneNode(true)));
      s.value = [...s.options].some((o) => o.value === saved[who]) ? saved[who] : '';
      s.onchange = () => {
        keep({ [castKey()]: { ...set()[castKey()], [who]: s.value } });
        paint();
      };
      return [el('span', null, who), s];
    }),
  );
}
/** → { name: voice } for the people of the script, or null when it is read by one voice */
export function castOf() {
  const names = peopleNow();
  if (!names.length) return null;
  const saved = set()[castKey()] || {};
  const there = new Set([...$('#vst-voice').options].map((o) => o.value));
  return Object.fromEntries(names.map((n) => [n, there.has(saved[n]) ? saved[n] : $('#vst-voice').value]));
}
/** The box as it is to be said: with the words you wanted said another way. */
export const scriptNow = () => saidAs($('#vst-text').value.trim(), $('#vst-saidas').value);

// ---------- making it ----------
const strongNow = () => Number($('#vst-strong').value) || STRONG;
export function paint() {
  const text = $('#vst-text').value;
  const { parts, cannot } = readScript(text);
  const more = byEleven() ? hooks.elevenLook?.(parts.length > 0) || {} : null;
  castNow();
  const b = $('#vst-make');
  b.textContent = making ? '⏹ Stop' : '▶ Say it';
  b.classList.toggle('danger', !!making);
  b.disabled = !making && !parts.length;
  const s = parts.length ? Math.round(guessSeconds(plainScript(text)) + parts.reduce((n, p) => n + p.pause, 0) / 1000) : 0;
  $('#vst-long').textContent = [s ? `about ${clock(s)}` : '', more?.cost || '', text.length > mostNow() * 0.8 ? `${text.length} of ${mostNow()} letters` : ''].filter(Boolean).join(' · ');
  $('#vst-cannot').textContent = more ? more.left || '' : cannot.length ? `${cannot.join(', ')}: this voice cannot make such sounds, so ${cannot.length > 1 ? 'they are' : 'it is'} left out.` : '';
  $('#vst-strong-num').textContent = `×${strongNow()}`;
  hooks.elevenPaint?.(making);
}
function stop() {
  if (!making) return;
  run++;
  making = 0;
  hooks.localWork?.('studio', 0);
  status(byEleven() ? 'Stopped. What ElevenLabs had already made is kept: “Say it” again goes on from there.' : 'Stopped.');
  paint();
}
hooks.stopVoiceStudio = stop;
async function make() {
  if (making) return stop();
  const text = $('#vst-text').value.trim();
  const voice = $('#vst-voice').value;
  if (byEleven()) return makeEleven(text, voice);
  const how = { strong: strongNow(), best: $('#vst-best').checked };
  const cast = castOf();
  let plan;
  try {
    const turns = cast ? readTurns(scriptNow()) : [{ who: '', text: scriptNow() }];
    plan = turns.flatMap((t) => {
      const p = neuParts(readScript(t.text).parts, cast?.[t.who] || voice, how);
      if (cast && p.length) p.at(-1).pause += 250; // someone else begins
      return p;
    });
  } catch (e) {
    return status(e.message || String(e));
  }
  if (!plan.length) return;
  const mine = (making = ++run);
  keep({ text, voice, ...how });
  player.pause();
  stopSpeaking(); // the engine says one thing at a time
  // the same words again are another try, as a person never says them twice the same way
  const again = (l) => l.text === text && l.voice === voice;
  const take = Math.max(-1, ...lines.filter(again).map((l) => l.take || 0)) + 1;
  const label = cast ? peopleLabel(cast) : labelOf(voice);
  hooks.localWork?.('studio', 1);
  paint();
  const t0 = Date.now();
  try {
    const sounds = [];
    let rate = 24000;
    for (const [i, p] of plan.entries()) {
      status(plan.length > 1 ? `Making part ${i + 1} of ${plan.length}…` : 'Making it…');
      const { data } = await Neu.clip({ voice: p.piece.voice, lang: p.lang, pieces: [p.piece], take, keep: false });
      neuUsed('the Voice Studio');
      if (run !== mine) return;
      const w = readWav(fromBase64(data));
      if (!w) throw new Error('the engine gave no sound');
      rate = w.rate;
      sounds.push({ pcm: w.pcm, gain: p.gain, pause: p.pause });
    }
    const pcm = joinParts(sounds, rate);
    const x = new Int16Array(pcm.buffer);
    const wav = wavOf(pcm, rate);
    const line = await addLine({ voice, label, text, how, take, seconds: x.length / rate, peaks: peaksOf(x, 48) }, wav, () => run === mine);
    if (!line) return; // stopped while it was being saved
    status(`${clock(line.seconds)} of speech, made in ${Math.max(1, Math.round((Date.now() - t0) / 1000))} s${take ? `. Try ${take + 1} of the same words` : ''}.`);
    if (open()) play(line, wav);
    else toast('Your line in the Voice Studio is ready');
  } catch (e) {
    if (run === mine) status(`It could not be made: ${e?.message || e}`);
  } finally {
    if (making === mine) {
      making = 0;
      hooks.localWork?.('studio', 0);
      paint();
    }
  }
}

const peopleLabel = (cast) => Object.keys(cast).slice(0, 4).join(', ') + (Object.keys(cast).length > 4 ? '…' : '');
async function makeEleven(text, voice) {
  if (!voice || !text) return;
  const take = Math.max(-1, ...lines.filter((l) => l.text === text && l.voice === voice).map((l) => l.take || 0)) + 1;
  const cast = castOf();
  const mine = work.start();
  if (!mine) return;
  player.pause();
  stopSpeaking();
  keep({ text, elevenVoice: voice });
  const t0 = Date.now();
  try {
    const got = await hooks.elevenSay({ voice, on: () => work.on(mine), status });
    if (!got || !work.on(mine)) return;
    let line;
    try {
      line = await saveLine({ voice, label: cast ? peopleLabel(cast) : got.label, text, take, how: { by: 'eleven' }, ext: got.ext }, got.bytes);
    } catch (e) {
      if (!open()) toast('Your line in the Voice Studio could not be saved', 5000);
      if (work.on(mine)) status(`It is there, but could not be saved: ${whyNot(e)}. Make room, then “Say it” again: it is not paid for twice.`);
      return;
    }
    got.done(); // at once: from now on the same words are another try
    const seen = seeLine(line);
    // Stop came while it was being saved: the same words are not free any more, so do not leave that standing
    if (!work.on(mine)) return void (making || status('It was ready already: it is in “Your lines” below.'));
    work.end(mine); // there is nothing left to stop
    const took = Math.max(1, Math.round((Date.now() - t0) / 1000));
    const tell = () => (status(`${line.seconds ? `${clock(line.seconds)} of speech, made` : 'Made'} in ${took} s${take ? `. Try ${take + 1} of the same words` : ''}.`), $('#vst-status').textContent);
    const told = tell();
    seen.then(() => $('#vst-status').textContent === told && tell()); // the length to the point
    if (open()) play(line, got.bytes);
    else toast('Your line in the Voice Studio is ready');
  } catch (e) {
    if (work.on(mine)) status(`It could not be made: ${e?.message || e}`);
  } finally {
    work.end(mine);
  }
}

// ---------- the lines ----------
const SOUND = { wav: 'audio/wav', mp3: 'audio/mpeg', flac: 'audio/flac', ogg: 'audio/ogg', m4a: 'audio/mp4' };
const DRAWN = 900; // seconds: a longer sound is not unpacked only to draw it
const lengthOf = (url) =>
  new Promise((done) => {
    const a = new Audio();
    const t = setTimeout(() => done(0), 8000);
    const end = (s) => (clearTimeout(t), done(Number.isFinite(s) ? s : 0));
    a.onloadedmetadata = () => end(a.duration);
    a.onerror = () => end(0);
    a.preload = 'metadata';
    a.src = url;
  });
/** A sound as a line that is not saved yet. Its length is read from the head of the file, which is quick. */
async function lineOf(line, bytes) {
  let { seconds } = line;
  if (!seconds) {
    const u = URL.createObjectURL(new Blob([bytes], { type: SOUND[line.ext] || SOUND.wav }));
    seconds = await lengthOf(u).finally(() => URL.revokeObjectURL(u));
  }
  const l = { id: `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`, at: Date.now(), ...line, seconds, bytes: bytes.length };
  if (l.peaks) l.peaks = rounded(l.peaks);
  return l;
}
/** Shown first; once only, also when the list was read anew just then. */
function onTop(l) {
  lines = [l, ...lines.filter((x) => x.id !== l.id)];
  paintLines();
}
const rounded = (peaks) => [...peaks].map((v) => Math.round(v * 100) / 100);
/** Keep a sound as a line, the newest first. still: false by then → it is not kept, and null comes back. */
async function saveLine(line, bytes, still = null) {
  const l = await lineOf(line, bytes);
  await voiceLines.add(l, bytes);
  if (still && !still()) return void (await drop(l.id));
  onTop(l);
  return l;
}
/**
 * The shape of a saved line, and its length to the point. After the saving: the sound was perhaps paid for, and unpacking
 * a long one takes a while and much memory, so one at a time, and nothing waits for it. The sound is read from the storage
 * when its turn comes: those that wait take no memory. A line that never got this far has a guessed shape, and plays.
 */
let seeing = Promise.resolve();
const seeLine = (l) => (seeing = seeing.then(() => look(l)));
async function look(l) {
  if (l.peaks || l.seconds >= DRAWN) return;
  try {
    const b = await unpack(await soundOf(l));
    const seen = { seconds: b.duration, peaks: rounded(peaksOf(b.getChannelData(0), 48)) };
    for (const x of new Set([l, ...lines.filter((x) => x.id === l.id)])) Object.assign(x, seen); // the list may have been read anew
    paintLines();
    await voiceLines.update(l.id, seen);
  } catch {
    // it plays all the same, or says that it cannot
  }
}
export const addLine = async (line, bytes, still = null) => {
  const l = await saveLine(line, bytes, still);
  if (l) seeLine(l);
  return l;
};
export const linesNow = () => lines;

// a paid sound the phone could not save (it is full) stays in the list with its bytes, until it is saved or deleted
const unsaved = new Map(); // id → { bytes, why, then: called once it is saved }
/** Why it was not saved; a full phone says so with a name alone, or not at all. */
const whyNot = (e) => (e?.name === 'QuotaExceededError' ? 'there is no room left on the phone' : e?.message || 'the phone did not take it');
const MOST_UNSAVED = 3;
const MOST_BYTES = 64 * 1024 * 1024;
/** Throws while too much waits to be saved: nothing more is asked for then, so it cannot pile up in memory. */
export function roomForMore() {
  if (unsaved.size < MOST_UNSAVED && [...unsaved.values()].reduce((n, x) => n + x.bytes.length, 0) < MOST_BYTES) return;
  throw new Error('there are sounds below that are not saved yet. Save or delete them first');
}
/** Like addLine, but when it cannot be saved it is shown all the same, and why says what went wrong. → { line, why } */
export async function keepLine(line, bytes, then = null) {
  const l = await lineOf(line, bytes);
  try {
    await voiceLines.add(l, bytes);
  } catch (e) {
    const why = whyNot(e);
    unsaved.set(l.id, { bytes, why, then });
    onTop(l);
    return { line: l, why };
  }
  onTop(l);
  then?.();
  seeLine(l);
  return { line: l, why: '' };
}
async function keepAgain(l) {
  const x = unsaved.get(l.id);
  if (!x || x.busy) return;
  x.busy = true;
  try {
    await voiceLines.add(l, x.bytes);
    if (!unsaved.delete(l.id)) return void (await voiceLines.remove(l.id)); // deleted meanwhile
    x.then?.();
    toast('It is saved now');
    seeLine(l);
  } catch (e) {
    x.why = whyNot(e);
    toast(`Still not saved: ${x.why}`, 4500);
  } finally {
    x.busy = false;
    paintLines();
  }
}
const player = new Audio();
let on = null; // the line in the player
let url = '';
const rows = new Map(); // id → { bars, btn, time }
async function drop(id) {
  if (!unsaved.delete(id)) await voiceLines.remove(id);
  lines = lines.filter((l) => l.id !== id);
}
export async function soundOf(line) {
  const wav = unsaved.get(line.id)?.bytes || (await voiceLines.sound(line.id));
  if (!wav) throw new Error('This line’s sound is no longer there');
  return wav;
}
export async function play(line, wav = null) {
  try {
    if (on?.id === line.id && player.src) return player.paused ? await player.play() : player.pause();
    player.pause();
    const bytes = wav || (await soundOf(line));
    tick(true);
    on = line;
    URL.revokeObjectURL(url);
    url = URL.createObjectURL(new Blob([bytes], { type: SOUND[line.ext] || SOUND.wav }));
    player.src = url;
    stopSpeaking();
    await player.play();
  } catch (e) {
    if (e?.name !== 'AbortError') toast(e?.message || 'Could not play it');
  }
}
function tick(rest = false) {
  const r = on && rows.get(on.id);
  if (!r) return;
  const at = rest ? 0 : player.currentTime / (on.seconds || 1);
  [...r.bars.children].forEach((b, i, all) => b.classList.toggle('past', i < Math.round(at * all.length)));
  r.time.textContent = clock(!rest && player.currentTime ? player.currentTime : on.seconds);
  const go = !rest && !player.paused;
  r.btn.textContent = go ? '⏸' : '▶';
  r.btn.setAttribute('aria-label', go ? 'Pause' : 'Play');
  if (go) requestAnimationFrame(() => tick());
}
player.onplay = player.onpause = player.onseeked = () => tick();
player.onended = () => ((player.currentTime = 0), tick(true));

async function out(line) {
  const ext = line.ext || 'wav';
  const how = await chooseOne(lineName(line.label, line.text, 'x').slice(0, -2), [
    { value: 'save', label: '⬇ Save to Downloads', sub: `A${/^(mp3|m4a)$/.test(ext) ? 'n' : ''} ${ext.toUpperCase()} file, in Download/Chronicle` },
    ...(line.words ? [{ value: 'words', label: '📄 Save its subtitles', sub: 'A VTT file, in Download/Chronicle' }] : []),
    { value: 'as', label: '💾 Save as…', sub: 'You pick the folder and the name' },
    { value: 'share', label: '⤴ Share', sub: 'Send it to another app' },
  ]);
  if (!how) return;
  try {
    if (how === 'words') return void (await saveBytes(lineName(line.label, line.text, 'vtt'), new TextEncoder().encode(line.words), 'download'));
    const wav = await soundOf(line);
    const name = lineName(line.label, line.text, ext);
    if (how === 'share') await shareBytes(name, wav);
    else await saveBytes(name, wav, how === 'as' ? 'as' : 'download');
  } catch (e) {
    if (!/cancel/i.test(e?.message || '')) toast(`Could not export it: ${e?.message || e}`);
  }
}
function paintLines() {
  rows.clear();
  $('#vst-lines').hidden = !lines.length;
  $('#vst-list').replaceChildren(
    ...lines.map((line) => {
      const row = el('div', 'vst-line');
      const words = el('button', 'vst-words', plainScript(line.text));
      words.type = 'button';
      if (!line.tool) words.title = 'Put these words back in the box';
      words.onclick = () => back(line);
      const btn = el('button', 'ghost-btn small', '▶');
      btn.type = 'button';
      btn.setAttribute('aria-label', 'Play');
      btn.onclick = () => play(line);
      const bars = el('div', 'vc-wave');
      bars.append(...(line.peaks || guessPeaks(line.text, 48)).map((h) => ((b) => ((b.style.height = `${Math.round(h * 100)}%`), b))(el('i'))));
      bars.onclick = async (e) => {
        const r = bars.getBoundingClientRect();
        const to = Math.max(0, Math.min(1, (e.clientX - r.left) / r.width)) * line.seconds;
        if (on?.id !== line.id || player.paused) await play(line);
        player.currentTime = to;
      };
      const time = el('span', 'cl-num', clock(line.seconds));
      const save = el('button', 'ghost-btn small', '⬇ Export');
      save.type = 'button';
      save.onclick = () => out(line);
      const del = el('button', 'ghost-btn small danger', '🗑');
      del.type = 'button';
      del.setAttribute('aria-label', 'Delete this line');
      del.onclick = async () => {
        if (!(await confirmSheet('Delete this line?', 'Its sound cannot be brought back. A file you exported stays.', 'Delete'))) return;
        if (on?.id === line.id) {
          player.pause();
          player.removeAttribute('src');
          on = null;
        }
        await drop(line.id);
        paintLines();
      };
      const ctl = el('div', 'vst-ctl');
      ctl.append(btn, bars, time);
      const foot = el('div', 'vst-foot');
      foot.append(el('span', 'dim', `${line.label}${line.take ? ` · try ${line.take + 1}` : ''}`), save, del);
      row.append(words, ctl, foot);
      const lost = unsaved.get(line.id);
      if (lost) {
        const again = el('button', 'ghost-btn small', 'Try to keep it again');
        again.type = 'button';
        again.onclick = () => keepAgain(line);
        const f = el('div', 'vst-foot');
        f.append(again);
        row.append(el('p', 'hint', `Not saved: ${lost.why}. It is gone when the app is closed. Make room and try again, or export it.`), f);
      }
      rows.set(line.id, { bars, btn, time });
      return row;
    }),
  );
  tick();
}
async function back(line) {
  const now = $('#vst-text').value.trim();
  if (line.tool) return; // not something that was said from the box
  if (now === line.text) return toTool('say');
  if (now && !lines.some((l) => l.text === now) && !(await confirmSheet('Replace the words in the box?', 'They were not said yet and would be lost.', 'Replace'))) return;
  if (!!byEleven() !== (line.how?.by === 'eleven')) await pickBy(line.how?.by === 'eleven' ? 'eleven' : 'here');
  toTool('say');
  $('#vst-text').value = line.text;
  if ([...$('#vst-voice').options].some((o) => o.value === line.voice)) $('#vst-voice').value = line.voice;
  $('#vst-strong').value = String(line.how?.strong || STRONG);
  $('#vst-best').checked = !!line.how?.best;
  voiceNow();
  paint();
  $('#vst-text').scrollIntoView({ block: 'center' });
}

// ---------- the marks ----------
function mark(m) {
  const box = $('#vst-text');
  const [a, b] = [box.selectionStart, box.selectionEnd];
  const v = box.value;
  box.focus();
  if (m === '^') box.setRangeText('^', b, b, 'end');
  else {
    // around what is selected, else from here on
    const space = a && !/\s$/.test(v.slice(0, a)) ? ' ' : '';
    const wrap = b > a && m !== 'pause' && m !== 'normal' && !SOUNDS.slice(0, 5).includes(m);
    const from = wrap || b === a ? a : b;
    box.setRangeText(wrap ? `${space}[${m}] ${v.slice(a, b).trim()} [normal]${/^\s/.test(v.slice(b)) || b === v.length ? '' : ' '}` : `${from === a ? space : ' '}[${m}]${/^[^\S\n]/.test(v.slice(b)) ? '' : ' '}`, from, b, 'end');
  }
  paint();
}

// ---------- the sheet ----------
const TOOLS = [
  ['say', '🗣 Say'],
  ['change', '🎭 Change a voice'],
  ['effect', '⚡ Sound effect'],
  ['music', '🎵 Music'],
  ['clean', '🧹 Clean up'],
  ['voices', '👥 Voices'],
  ['dub', '🌍 Dub'],
  ['write', '📝 Write down'],
  ['history', '🕘 Made before'],
  ['mix', '🎚 Mix'],
];
let tool = 'say';
let ready = null; // is the voice of the phone there? null: not known yet
/** What the page shows for this engine and this tool. */
export function toTool(id = tool) {
  const cloud = byEleven();
  tool = cloud || id === 'mix' ? id : 'say';
  const key = !cloud || !!String(state.settings.elevenKey || '').trim();
  $('#vst-by-note').textContent = cloud
    ? 'What you send – the words, and for some tools a recording – goes to ElevenLabs and uses credits of your account there. What comes back is kept on this phone.'
    : 'Made here, without a connection. ElevenLabs has more voices, sounds without words, and more tools.';
  $('#ves-need').hidden = key;
  if (!key) $('#ves-key').value = '';
  $('#ves-used').hidden = !cloud || !key;
  $('#vst-tools').replaceChildren(
    ...TOOLS.filter(([t]) => cloud || t === 'say' || t === 'mix').map(([t, label]) => {
      const b = el('button', 'chip-btn', label);
      b.type = 'button';
      b.setAttribute('aria-pressed', String(t === tool));
      b.onclick = () => toTool(t);
      return b;
    }),
  );
  $('#vst-get').hidden = cloud || ready !== false || tool !== 'say';
  $('#vst-main').hidden = tool !== 'say' || (cloud ? !key : !ready);
  for (const q of ['#vst-voice-note', '#vst-clone', '#vst-tune', '#vst-marks-help', '#vst-strong-row', '#vst-best-row']) $(q).hidden = cloud;
  $('#ves-how').hidden = $('#ves-marks-help').hidden = !cloud;
  $('#vst-text').maxLength = mostNow();
  $('#ves-page').hidden = tool === 'say' || (tool !== 'mix' && !key);
  if ($('#ves-page').hidden) hooks.studioClosed?.(); // left for “Say”: its microphone and what it plays end too
  else hooks.studioPage?.(tool);
  paintMarks();
  paint();
}
async function pickBy(v) {
  $('#vst-by').value = v;
  keep({ by: v });
  toTool();
  await Promise.all([fillVoices(), byEleven() ? hooks.elevenOpen?.() : null]);
  paint();
}
async function paintGet(note = '', pick = '') {
  const s = await neuStatus(true);
  ready = !!s.ready;
  toTool();
  $('#vst-files').hidden = !s.engine;
  $('#vst-get-note').textContent = note || (s.engine ? '' : Neu ? 'This build of the app has no NeuTTS engine.' : 'The Voice Studio works in the Android app.');
  if (s.ready && !byEleven()) fillVoices(pick);
}
const SOUNDS = ['laughs', 'chuckles', 'sighs', 'gasps', 'clears throat', 'crying', 'whispers', 'shouts', 'sarcastic', 'curious', 'singing'];
function paintMarks() {
  const cloud = byEleven();
  if ($('#vst-marks').dataset.by === String(cloud)) return;
  $('#vst-marks').dataset.by = String(cloud);
  $('#vst-marks').replaceChildren(
    ...[...MARKS, ...(cloud ? SOUNDS : []), '^'].map((m) => {
      const b = el('button', 'chip-btn', m === '^' ? (cloud ? '^ stressed' : '^ goes up') : m);
      b.type = 'button';
      b.onpointerdown = (e) => e.preventDefault(); // the box keeps its cursor and what is selected
      b.onclick = () => mark(m);
      return b;
    }),
  );
}
export async function openVoiceStudio() {
  const s = set();
  $('#vst-by').value = s.by === 'eleven' ? 'eleven' : 'here';
  $('#vst-people').checked = !!s.people;
  $('#vst-saidas').value = s.saidas || '';
  if (!$('#vst-text').value) $('#vst-text').value = s.text || '';
  $('#vst-strong').value = String(s.strong || STRONG);
  $('#vst-best').checked = !!s.best;
  if (!making) status('');
  openSheet('#voice-studio', true);
  toTool();
  // the lines at once: the voices come from the network, and what is saved or deleted until then must not be undone here
  const list = voiceLines.list().then((all) => {
    lines = [...lines.filter((l) => unsaved.has(l.id)), ...all.filter((l) => !unsaved.has(l.id))];
    paintLines();
  });
  await Promise.all([list, paintGet(), byEleven() ? hooks.elevenOpen?.().then(() => fillVoices()) : null]);
}
hooks.openVoiceStudio = openVoiceStudio;
$('#open-voice-studio').onclick = $('#vs-neu-studio').onclick = () => openVoiceStudio();
$('#vs-eleven-studio').onclick = () => (keep({ by: 'eleven' }), openVoiceStudio());
$('#vst-page').onclick = () => window.open(NEUTTS_PAGE, '_blank', 'noopener');
$('#vst-pick').onclick = async () => paintGet(await pickNeuFiles($('#vst-get-note')));
$('#vst-clone').onclick = () => hooks.openClone();
// a voice was made or deleted on the cloning page: the new one is picked
const others = hooks.neuVoicesChanged;
hooks.neuVoicesChanged = (name) => {
  others?.(name);
  if (open() && !byEleven()) fillVoices(name || $('#vst-voice').value);
};
$('#vst-voice').onchange = () => {
  keep(byEleven() ? { elevenVoice: $('#vst-voice').value } : { voice: $('#vst-voice').value });
  voiceNow();
};
$('#vst-text').oninput = $('#vst-strong').oninput = paint;
$('#vst-by').onchange = () => pickBy($('#vst-by').value);
$('#vst-people').onchange = () => (keep({ people: $('#vst-people').checked }), paint());
$('#vst-saidas').onchange = () => (keep({ saidas: $('#vst-saidas').value }), paint());
$('#ves-key').onchange = () => {
  state.settings.elevenKey = $('#ves-key').value.trim();
  saveSettings(state.settings);
  pickBy('eleven');
};
$('#vst-text').onchange = () => keep({ text: $('#vst-text').value });
$('#vst-strong').onchange = $('#vst-best').onchange = () => keep({ strong: strongNow(), best: $('#vst-best').checked });
$('#vst-make').onclick = make;
$('#voice-studio').addEventListener('sheet-close', () => {
  player.pause();
  stopSpeaking(); // a tuning that is tried
  keep({ text: $('#vst-text').value });
  hooks.tuneBack?.();
  hooks.studioClosed?.();
});
