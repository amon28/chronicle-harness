// Read aloud like an audiobook (decision 616): a reply, or the chat from one message on, in pieces one after another, with
// pause, back and forward, speed and a sleep timer – in the bar above the message box, in Android's media notification and
// on headphones (ReaderPlugin.java). The words are said by src/speech.js, whichever of the voices is picked.
//
// It goes on with the screen off under the background protection the app has already (GenerationService, through
// hooks.localWork): it is started while the app is on screen, by your tap, which is what Android 17 asks of an app that
// plays sound in the background. A second service would only be a second notification.
import { Capacitor, registerPlugin } from '@capacitor/core';
import { isPrivateChat } from '../privatechat.js';
import { asleep, isReadable, otherMessage, piecesOf, SLEEP, timeLeft } from '../readaloud.js';
import { byApp, isPaid, phoneVoice, prepareSpeech, speak, stopSpeaking } from '../speech.js';
import { selectConv } from './chatlist.js';
import { chooseOne, confirmSheet } from './choose.js';
import { $, hooks, pref, saidBy, state, toast, userName } from './core.js';
import { setPref } from './extras.js';
import { msgNode, reachMessage } from './render.js';

const Reader = globalThis.__ocmReader || (Capacitor.isNativePlatform() ? registerPlugin('Reader') : null);
const RELEASE_MS = 15 * 60000; // paused this long: the notification and the protection go; the bar in the app stays
const SPEEDS = [0.75, 1, 1.25, 1.5, 1.75, 2];

/** R: { pieces, at, conv, chat (more messages may follow), playing, sleep, phone (an online voice failed), out (shown outside) } */
let R = null;
let gen = 0; // each start, pause and jump: what an earlier piece says when it ends is no longer heard
let releaseT = 0;

// ElevenLabs or NeuTTS (decision 655): the app plays it, and it is the one that holds the phone's sound
const online = (p) => !R?.phone && byApp(p.engine, p.voice);
const rate = () => Number(pref('ttsRate')) || 1;
const speakerOf = (conv, m) => (m.role === 'user' ? userName(conv) : saidBy(conv, m));

/** Read these: pieces already made. list: { conv, pieces, chat } */
function begin(list) {
  stop();
  if (!list.pieces.length) return;
  R = { at: 0, playing: true, sleep: null, phone: false, out: false, ...list };
  play();
}

async function play() {
  const mine = ++gen;
  const r = R;
  if (!r) return;
  clearTimeout(releaseT);
  r.playing = true;
  hold();
  draw();
  let begun = false;
  while (R === r && gen === mine) {
    const p = r.pieces[r.at];
    if (!p) return finish(r);
    draw();
    tell();
    const next = r.pieces[r.at + 1];
    if (next && online(next)) prepareSpeech(next.text, next); // made while this one is said: no gap between them
    const how = await say(p, begun ? 0 : undefined, next);
    begun = true;
    if (R !== r || gen !== mine) return;
    if (how === 'stopped') return r.out ? pause(true) : stop(); // something else in the app speaks, or the microphone was opened
    if (how === 'error') {
      if (!r.out) return stop();
      toast('The voice stopped – tap play to go on from here', 5000);
      return pause();
    }
    r.at++;
    if (r.at >= r.pieces.length && r.chat) more(r);
    if (asleep(r.sleep, r.pieces[r.at])) {
      r.sleep = null;
      if (r.pieces[r.at]) return pause(false, true);
    }
  }
}
/** patience, next: src/neutts.js (decision 660). */
function say(p, patience, next) {
  return new Promise((resolve) => {
    speak(p.text, {
      rate: rate(),
      mood: p.mood,
      expressions: p.expressions,
      patience,
      next: R?.phone ? null : next,
      ...(online(p) ? { voice: p.voice || null, engine: p.engine } : phoneVoice(p)),
      onEnd: resolve,
      // it said why once: the rest is read by the phone's voice, not tried again each time
      onPhone: () => R && ((R.phone = true), tell()),
      onHeld: () => R?.playing && pause(), // a call, or another player: play goes on with this piece
    }).catch((e) => {
      toast(e?.message || 'Could not read it aloud');
      resolve('error');
    });
  });
}
/** The chat went on while it was read: what is finished by now follows. */
function more(r) {
  const seen = new Set(r.pieces.map((p) => p.key));
  const from = r.conv.messages.indexOf(r.pieces.at(-1)?.key);
  if (from >= 0) r.pieces.push(...r.chat(r.conv.messages.slice(from + 1).filter((m) => !seen.has(m))));
}
function finish(r) {
  if (R === r) stop();
}

function pause(silent = false, letGo = false) {
  if (!R) return;
  gen++;
  R.playing = false;
  if (!silent) stopSpeaking();
  draw();
  if (letGo) return release();
  tell();
  clearTimeout(releaseT);
  releaseT = setTimeout(release, RELEASE_MS);
}
function stop() {
  gen++;
  const was = R;
  R = null;
  if (was) stopSpeaking();
  if (was) release(was);
  draw();
}
function toggle() {
  if (R?.playing) pause();
  else if (R) play();
}
function jump(i) {
  if (!R || i < 0) return;
  if (i >= R.pieces.length && R.chat) more(R);
  if (i >= R.pieces.length) return stop();
  gen++;
  stopSpeaking();
  R.at = i;
  R.held = false;
  play();
}

// ---------- outside the app: the media notification, headphones, and staying awake ----------
/** One short reply needs none of it; the rest is kept going with the screen off. */
function hold() {
  if (!Reader || R.out || (R.pieces.length < 2 && !R.chat)) return;
  R.out = true;
  hooks.localWork?.('reading', 1);
}
function release(r = R) {
  clearTimeout(releaseT);
  if (!r?.out) return;
  r.out = false;
  hooks.localWork?.('reading', 0);
  Reader.hide().catch(() => {});
}
function tell() {
  if (!Reader || !R?.out) return;
  const closed = isPrivateChat(R.conv);
  const p = R.pieces[R.at];
  Reader.show({
    title: closed ? 'Reading aloud' : R.conv.title || 'New chat',
    text: closed ? '' : `${p ? p.who || speakerOf(R.conv, p.key) : ''} · ${timeLeft(R.pieces, R.at, rate())} left`,
    uri: `chronicle://open?conv=${encodeURIComponent(R.conv.id)}`,
    playing: R.playing,
    own: !!p && online(p), // the page plays it, and the WebView asks Android for the sound (ReaderPlugin.java)
  })
    .then((x) => x?.focus === false && R?.playing && (toast('Another app is using the sound – try again when it is quiet', 4000), pause()))
    .catch(() => {});
}
Reader?.addListener('control', ({ what }) => {
  if (!R) return void Reader.hide().catch(() => {});
  // hold / unhold: a call or another app's short sound; it goes on by itself after it, unless you had paused it
  if (what === 'hold') return void (R.playing && (pause(), (R.held = true)));
  if (what === 'unhold') return void (R.held && !R.playing && ((R.held = false), play()));
  R.held = false;
  if (what === 'pause') pause();
  else if (what === 'play') play();
  else if (what === 'toggle') toggle();
  else if (what === 'next') jump(R.at + 1);
  else if (what === 'prev') jump(Math.max(0, R.at - 1));
  else if (what === 'stop') stop();
});
hooks.readStop = stop;

// ---------- the bar ----------
function draw() {
  const bar = $('#tts-pill');
  bar.hidden = !R;
  if (!R) return;
  const long = R.pieces.length > 1 || !!R.chat;
  for (const id of ['#tts-prev', '#tts-next', '#tts-more']) $(id).hidden = !long;
  const play = $('#tts-play');
  play.setAttribute('aria-label', R.playing ? 'Pause' : 'Play');
  play.innerHTML = R.playing ? '<svg viewBox="0 0 24 24"><path d="M8 5v14M16 5v14"/></svg>' : '<svg viewBox="0 0 24 24"><path d="M8 5l11 7-11 7z"/></svg>';
  const p = R.pieces[Math.min(R.at, R.pieces.length - 1)];
  $('#tts-what').textContent = long ? `${R.playing ? p.who || speakerOf(R.conv, p.key) : 'Paused'} · ${timeLeft(R.pieces, R.at, rate())}${R.sleep ? ' · timer' : ''}` : R.playing ? 'Reading…' : 'Paused';
}
$('#tts-play').onclick = toggle;
$('#tts-stop').onclick = stop;
$('#tts-prev').onclick = () => R && jump(Math.max(0, R.at - 1));
$('#tts-next').onclick = () => R && jump(R.at + 1);
/** A tap on what is being read: that message, in its chat. */
$('#tts-what').onclick = async () => {
  const p = R?.pieces[Math.min(R.at, R.pieces.length - 1)];
  if (!p) return;
  const { conv } = R;
  const other = state.current?.id !== conv.id;
  if (other) await selectConv(conv.id);
  const i = state.current.messages.indexOf(p.key);
  if (i < 0) return;
  if (other) return hooks.goToMessage?.(state.current, i); // after the chat has gone to the place you were reading
  reachMessage(i);
  msgNode(i)?.scrollIntoView({ block: 'start', behavior: 'smooth' });
};
$('#tts-more').onclick = async () => {
  const r = R;
  if (!r) return;
  const what = await chooseOne('Reading aloud', [
    { label: `Speed: ${rate()}×`, value: 'speed' },
    { label: `Sleep timer: ${r.sleep ? (r.sleep.at ? `at ${new Date(r.sleep.at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}` : 'after this message') : 'off'}`, value: 'sleep' },
    { label: 'Next message', value: 'next' },
    { label: 'Previous message', value: 'prev' },
  ]);
  if (R !== r || !what) return;
  if (what === 'next' || what === 'prev') {
    const i = otherMessage(r.pieces, r.at, what === 'next' ? 1 : -1);
    if (i < 0) return toast(what === 'next' ? 'This is the last message' : 'This is the first message it reads');
    return jump(i);
  }
  if (what === 'speed') {
    const v = await chooseOne('Speed', SPEEDS.map((s) => ({ label: `${s}×`, value: s, current: s === rate() })), 'Also in Settings › Voice');
    if (!v) return;
    setPref('ttsRate', v);
    if (R === r && r.playing) jump(r.at); // this piece again, at the new speed
    else draw();
    return;
  }
  const s = await chooseOne('Stop by itself', SLEEP);
  if (R !== r || !s) return;
  r.sleep = s === 'off' ? null : s === 'msg' ? { key: r.pieces[r.at]?.key } : { at: Date.now() + Number(s) * 60000 };
  draw();
};

// ---------- what is read ----------
/** One message. parts: [{ text, voice, engine }] as engine.js makes them (speechOf). */
hooks.readParts = (conv, msg, parts) => {
  const p = piecesOf(parts, msg, online);
  if (p.length) begin({ conv, pieces: p });
};
/** The chat from this message on, yours and theirs; it goes on with what is written meanwhile. */
hooks.readFrom = async (conv, index) => {
  const chat = (msgs) => msgs.filter((m) => isReadable(m) && (!m.overview || m === conv.messages[index])).flatMap((m) => piecesOf(hooks.speechOf(conv, m), m, online));
  stop();
  const pieces = chat(conv.messages.slice(index));
  if (!pieces.length) return toast('Nothing to read from here');
  // an online voice is paid by the character: said first when it is more than a long reply
  const chars = pieces.filter((p) => isPaid(p.engine, p.voice)).reduce((n, p) => n + p.text.length, 0);
  if (chars > 5000 && !(await confirmSheet('Read all of it with ElevenLabs?', `About ${chars.toLocaleString()} characters, ${timeLeft(pieces, 0, rate())}. ElevenLabs counts them against your credits as they are read – stopping earlier uses fewer.`, 'Read it', 'Not now'))) return;
  if (hooks.voiceActive?.()) return;
  begin({ conv, pieces, chat });
};
/** Is a whole chat being read? A new reply is then read when its turn comes, not at once over it. */
hooks.readingChat = () => !!R?.chat;
/** The chat is being deleted: its words are not read on. */
hooks.readingGone = (id) => R?.conv.id === id && stop();
