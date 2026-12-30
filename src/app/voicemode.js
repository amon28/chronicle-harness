// Voice mode: a hands-free conversation. Listen (live text on screen) → send → read the reply aloud sentence
// by sentence while it is still being written → listen again. Tap the circle to interrupt the reply and talk,
// or to send what you said; a few silences in a row pause it.
// While an agent works in steps (decision 618) it goes on listening: what you say is a message typed meanwhile – it waits
// for the reply's end, or steers with ↪ – and "stop" ends the work.
import { $, chatPersona, hooks, personaById, pref, state, toast } from './core.js';
import { canListen, canListenLive, closedUpto, isPaid, keepScreen, listen, listenLive, micPermission, nextSpeakable, prepareSpeech, speakParts, speechText, stopSpeaking, warmVoice } from '../speech.js';
import { speechPieces } from '../elevenlabs.js';
import { stripChoices } from '../choices.js';
import { quotesIn, replyParts, replyVoice, withMood } from './readvoices.js';
import { doingNow, HOLD_MS, inSteps, isYou, PROGRESS_FIRST_MS, PROGRESS_MS, spokenOrder } from '../voicework.js';
import { paragraphsOf, soonUpto } from '../readsoon.js';
import { speedSwitch } from '../speedswitch.js';
import { autoGrow, holdMessage, input, isRpConv, send, stopStream } from './engine.js';
import { roundWords, wordsOf } from '../notices.js';
import { waitsFor } from './sides.js';

const readyAhead = speedSwitch({ id: 'voice-next-ready', group: 'voice', name: 'Conversation with an ElevenLabs voice: make the next words while it speaks' });
const startsEarly = speedSwitch({ id: 'narrator-starts-early', group: 'voice', name: 'Conversation with several voices: the narrator begins before the paragraph is finished' });
const MAX_SILENCES = 5; // decision 568: two (about ten seconds of thinking) paused it, and it had to be tapped
const V = { active: false, phase: 'idle', live: null, silences: 0, busy: 0, inline: true };
hooks.voiceActive = () => V.active;

const ui = () => $('#voice-mode');
function show(phase, text = '') {
  V.phase = phase;
  const box = ui();
  box.dataset.phase = phase;
  $('#vm-held').hidden = !V.held;
  $('#vm-status').textContent = { listening: 'Listening… – it sends when you pause', thinking: 'Thinking…', speaking: V.works ? 'Speaking – tap to talk' : 'Speaking – tap to interrupt', working: V.held ? 'It gets this after its reply' : V.asked ? 'Working… – tap to talk' : 'Working… – say more, or “stop”', paused: 'Paused – tap to talk', idle: '' }[phase] || '';
  if (text !== null) $('#vm-text').textContent = text;
  awake();
}
let lit = false;
/**
 * The screen stays on while it listens, thinks and speaks: gone dark, it closed the microphone and paused after the answer.
 * Not where only your hand goes on with it: paused, a question of the agent's, or its work after it stopped listening.
 */
function awake() {
  const on = V.active && V.phase !== 'paused' && !ui().hidden && !(V.phase === 'working' && V.asked && !V.held);
  if (on !== lit) keepScreen((lit = on));
}
const level = (x) => ui().style.setProperty('--vm-level', String(x));

async function turn() {
  if (!V.active) return;
  if (document.hidden) return show('paused', ''); // not on screen: the microphone stays closed (decision 650)
  show('listening', '');
  const conv = state.current;
  let text = '';
  try {
    if (V.inline) {
      V.live = listenLive({ pause: Number(pref('voicePause')) || 1800, onPartial: (t) => ($('#vm-text').textContent = t), onLevel: level });
      const { loudness } = V.live;
      text = (await V.live.promise).trim();
      if (text) V.mine = loudness?.() ?? V.mine; // your voice, to know it from a TV's while an agent works
    } else text = (await listen()).trim(); // no microphone permission: the system's own listening screen
  } catch (e) {
    if (!V.active) return;
    // the phone's recogniser was busy or lost its connection for a moment (5, 8, 10, 11): it is asked again by itself
    if (/error (5|8|10|11)\b/.test(e?.message || '') && ++V.busy <= 3) {
      V.live = null;
      await new Promise((r) => setTimeout(r, globalThis.__ocmVoiceRetry ?? 500));
      return turn();
    }
    toast(e.message || 'Voice input failed', 3500);
    return show('paused', '');
  } finally {
    V.live = null;
    level(0);
  }
  if (!V.active) return;
  V.busy = 0;
  if (!text) {
    V.silences++;
    if (V.silences >= MAX_SILENCES) return show('paused', '');
    return turn();
  }
  V.silences = 0;
  // another chat was opened meanwhile (a notification): the words are not sent there (decision 750)
  if (state.current !== conv && state.current !== waitsFor(conv)) {
    if (!hooks.heardFor(conv, text)) input.value = [input.value.trimEnd(), text].filter(Boolean).join(' ');
    autoGrow();
    end();
    return toast('Voice mode ended – another chat was opened', 3000);
  }
  if (/^(stop|end|exit|goodbye)( voice( mode)?)?[.!]?$/i.test(text)) return end();
  await converse(text);
}

// ---------- while an agent works (decision 618) ----------
/** Nothing is heard any more, and what was heard so far does not count (the app is about to speak, a question is open). */
function deafen() {
  const l = V.work;
  V.work = null;
  V.partial = '';
  l?.stop();
  level(0);
}
/** Listens beside the work, once: the words go to heard(). A few silences in a row, and it waits for a tap instead. */
function hearWork(conv) {
  if (V.work || V.asked || V.held || document.hidden) return;
  // Android's listening screen never comes up by itself over the work; and where you want it only on a tap
  if (!V.inline || (!pref('voiceWork') && !V.talk)) return void (V.asked = true);
  const l = (V.work = listenLive({ pause: Number(pref('voicePause')) || 1800, onPartial: (t) => V.work === l && (V.partial = t), onLevel: (x) => V.work === l && level(x) }));
  l.promise.then(
    (t) => {
      if (V.work !== l) return;
      V.work = null;
      V.partial = '';
      V.busy = 0;
      level(0);
      heard(conv, String(t || '').trim(), l.loudness?.());
    },
    () => {
      if (V.work !== l) return;
      // the recogniser is busy or lost its connection: tried again a few times, then only on a tap
      V.partial = '';
      if (++V.busy > 3) V.asked = true;
      if (V.asked) V.talk = false;
      setTimeout(() => V.work === l && (V.work = null), globalThis.__ocmVoiceRetry ?? 1000);
    },
  );
}
function heard(conv, text, loud = null) {
  if (!V.active || state.current !== conv) return;
  V.talk = false;
  // the rules for noise (decision 587) hold here more strictly, as nobody waits for words: a voice far quieter than yours is none
  if (!text || !isYou(loud, V.mine)) {
    if (++V.silences >= MAX_SILENCES) V.asked = true;
    return;
  }
  V.silences = 0;
  const order = spokenOrder(text);
  if (order === 'end') return end();
  if (order === 'stop') return state.runs.has(conv.id) ? halt() : undefined; // it was done already: nothing to stop, and no message
  // shown for a moment first: a tap drops what was not meant for it, or makes it steer at once
  V.held = { text, until: Date.now() + (globalThis.__ocmVoiceHold ?? HOLD_MS) };
  show('working', text);
}
/** The spoken "stop", as a tap on ■ does. */
function halt() {
  V.gen++;
  V.held = null;
  deafen();
  stopSpeaking();
  if (state.runs.has(state.current?.id)) stopStream();
  toast('Stopped', 2000);
  return turn();
}
/** What you said goes where typed words go: into the queue, with ↪ to the agent now, or as a message when it is done already. */
function passOn(now = false) {
  const { text } = V.held;
  V.held = null;
  const runs = state.runs.has(state.current?.id);
  if (hooks.boxBusy() || (!runs && state.queues.get(state.current?.id)?.length)) {
    hooks.sayBeside(text, { steer: now });
    if (runs && !now) toast('Added – it gets this after its reply', 3000);
    return;
  }
  input.value = text;
  autoGrow();
  if (now && runs) holdMessage({ steer: true });
  else {
    const waiting = state.runs.has(state.current?.id);
    send();
    if (waiting) toast('Added – it gets this after its reply', 3000);
  }
}
$('#vm-now').onclick = () => V.held && passOn(true);
$('#vm-drop').onclick = () => {
  V.held = null;
  show('working', '');
};
/** Is a message of yours still to be answered: one in the queue, or one just being sent? */
const waits = (conv) => hooks.sending?.() || state.queues.get(conv.id)?.[0]?.urgent || (state.queues.get(conv.id)?.length > 0 && !state.stopped.has(conv.id) && !conv.messages.at(-1)?.error);

/** Send what was said and read the new replies aloud as they arrive, then listen again. */
async function converse(text) {
  const mine = (V.gen = (V.gen || 0) + 1); // interrupted or ended: this loop is over, though nothing was being said (decision 596)
  const conv = state.current;
  // a reply you stopped is still ending (a tool that takes a moment): the words would wait in the queue it left behind
  for (let i = 0; i < 40 && state.runs.has(conv.id) && state.stopped.has(conv.id); i++) await new Promise((r) => setTimeout(r, 250));
  if (!V.active || V.gen !== mine || state.current !== conv) return;
  const from = conv.messages.length;
  show('thinking', text);
  if (hooks.boxBusy()) hooks.sayBeside(text, { first: true }); // what you typed, or an edit you have open, stays as it is
  else {
    input.value = text;
    autoGrow();
    send();
  }
  await follow(conv, from, mine);
}

/** Reads the replies from message `from` on aloud as they are written, and hears you while an agent works; then it listens again. */
async function follow(conv, from, mine, before = null) {
  const spoken = new Map(before ? [before] : []); // message → how much of its text has been read
  const roundOf = new Map(); // message → the step its text belongs to: with each step the text begins anew
  const begun = new Set(); // messages some of which was heard: the rest follows at once
  const saidOf = new Map(); // message → how much of its filtered text (dialogue only / no actions) has been said
  const voicesOf = new Map(); // message in several voices → { said, quotes } (decision 613)
  let idle = 0;
  let toldAt = Date.now() + PROGRESS_FIRST_MS - PROGRESS_MS;
  let told = '';
  /**
   * What is to be said of m now: { m, list, … }, or null while there is nothing new. It writes nothing down – what it found
   * may never be said –, that is note()'s part. list null: nothing to say in it, but it is read.
   */
  const pick = (m) => {
    const round = m.rounds?.length || 0;
    if (roundOf.has(m) && roundOf.get(m) !== round) for (const x of [spoken, saidOf, voicesOf]) x.delete(m); // its new words were taken for read
    roundOf.set(m, round);
    const body = bodyOf(m);
    const at = spoken.get(m) || 0;
    const who = personaById(m.personaId) || chatPersona(conv);
    const dialogueOnly = pref('ttsDialogue') && isRpConv(conv, who);
    const skipActions = !!pref('ttsSkipActions');
    const found = { m, round, body };
    let words;
    // decision 613: several voices – a finished paragraph at a time, as who says something can stand after it; the
    // narration before its first quote a sentence at a time, where speech is known to stand in quotes
    const was = voicesOf.get(m);
    const soon = m.streaming && startsEarly() && (was?.quotes ?? quotesIn(conv, body));
    const till = !m.streaming ? body.length : soon ? soonUpto(body) : paragraphsOf(body);
    const many = !saidOf.has(m) && (was || !at) ? replyParts(conv, m, body.slice(0, till), { dialogueOnly, skipActions, skip: was?.said || 0, quotes: soon || was?.quotes }) : null;
    if (many) {
      if (till <= at) return null;
      found.upto = till;
      let { parts } = many;
      // no dialogue in all of it: it is read whole, as below
      if (!m.streaming && dialogueOnly && !many.chars) parts = replyParts(conv, m, body, { skipActions })?.parts || [{ text: speechText(body, { skipActions }), ...replyVoice(who) }];
      found.voices = { said: many.chars, quotes: many.quotes };
      words = parts;
    } else if (dialogueOnly || skipActions) {
      // decision 509: the reply so far is filtered as one, up to where no quote or *action* is open, and what is new
      // in it is said (filtered a sentence at a time, narration was read and split *actions* kept their words)
      const upto = m.streaming ? closedUpto(body) : body.length;
      if (upto <= at) return null;
      found.upto = upto;
      const all = speechText(body.slice(0, upto), { dialogueOnly, skipActions, strict: true });
      // a reply with no dialogue at all is read whole, as tapping 🔊 on it does
      const whole = !m.streaming && dialogueOnly && !all && !saidOf.get(m) ? speechText(body, { skipActions }) : '';
      const before = saidOf.get(m) || 0;
      words = (whole || all.slice(before)).replace(/^\s*…\s*/, '').trim();
      found.filtered = whole ? whole.length : all.length;
    } else {
      const chunk = m.streaming ? nextSpeakable(body, at) : { text: body.slice(at), upto: body.length };
      // only blank lines are left: it is all said once it is complete (it waited for them for ever)
      if (!chunk.text.trim() && m.streaming) return null;
      found.upto = chunk.upto;
      words = speechText(chunk.text, {});
    }
    if (!words?.length || words[0].text === '') return { ...found, list: null };
    const list = typeof words === 'string' ? [{ text: words, ...replyVoice(who) }] : words;
    return { ...found, list: withMood(conv, m, body.slice(0, found.upto), list) }; // the mood so far (decision 658)
  };
  const note = ({ m, round, upto, filtered, voices }) => {
    roundOf.set(m, round);
    spoken.set(m, upto);
    if (filtered != null) saidOf.set(m, filtered);
    if (voices) voicesOf.set(m, voices);
  };
  let ahead = null; // what pick() found while the words before it were heard: it is said next
  /** Is it still what m says, or said in the step before this one? (not after another version of it, or a changed text) */
  const holds = ({ m, round, body, upto }) => conv.messages.includes(m) && ((m.rounds?.length || 0) === round ? bodyOf(m) : stripChoices(roundWords(m, round))).startsWith(body.slice(0, upto));
  /**
   * While the last sound of what is said plays – so nothing else is being asked for –, what comes after it is looked for, and
   * its first piece made. Only where words are paid voices' to say: the phone's get theirs at once, and in longer pieces.
   */
  const peek = () => {
    if (ahead || V.away || !V.active || V.gen !== mine || state.current !== conv || hooks.trOn?.(conv)) return;
    for (const m of conv.messages.slice(from)) {
      const next = m.role === 'assistant' && pick(m);
      if (!next?.list) continue;
      // a word or two would be over before the next words are made
      if (next.list.every((p) => isPaid(p.engine, p.voice)) && !(m.streaming && next.list.reduce((n, p) => n + p.text.length, 0) < 40)) {
        ahead = next;
        prepareSpeech(speechPieces(next.list[0].text)[0], next.list[0]);
      }
      return;
    }
  };
  V.held = null;
  V.asked = V.works = V.away = false;
  V.talk = !!V.screen;
  for (;;) {
    if (!V.active || V.gen !== mine) return;
    // decision 509: another chat opened – voice mode ends (it stayed on "Thinking" or "Speaking" with nothing to stop)
    if (state.current !== conv) {
      end();
      toast('Voice mode ended – another chat was opened', 3000);
      return;
    }
    const running = state.runs.has(conv.id) || waits(conv);
    const msgs = conv.messages.slice(from).filter((m) => m.role === 'assistant');
    V.works = state.runs.has(conv.id) && inSteps(msgs.at(-1));
    // a question of the agent's is on the screen under this one: it is shown, and nothing listens (a yes is given by hand)
    const asks = state.asking.has(conv.id);
    if (ui().hidden !== asks) {
      ui().hidden = asks;
      if (asks) deafen();
    }
    if (V.held && Date.now() >= V.held.until) passOn();
    if (V.works && !asks) hearWork(conv);
    if (V.talk && !V.screen && !V.work && (!V.works || V.asked || document.hidden)) V.talk = false; // nothing listens (any more): it may speak again
    const mouthShut = asks || !!V.partial || V.held || V.talk; // you are talking, or about to
    if (V.partial) show(V.works ? 'working' : 'listening', V.partial);
    let said = false;
    if (ahead && (hooks.trOn?.(conv) || !holds(ahead))) ahead = null;
    for (const m of mouthShut ? [] : ahead ? [ahead.m] : msgs) {
      // decision 613: with translation on it is read in your language – once all of it is written and translated
      if (hooks.trOn?.(conv)) {
        if (m.streaming) break;
        await hooks.translateReply(conv, m);
        if (!V.active || V.gen !== mine) return;
      }
      const next = ahead || pick(m);
      ahead = null;
      if (!next) continue;
      note(next);
      if (!next.list) continue;
      said = true;
      deafen(); // it would hear itself
      show('speaking', null);
      let look;
      await say(next.list, begun.has(m) ? 0 : 2000, readyAhead() ? () => ((look = setInterval(peek, 250)), peek()) : null);
      clearInterval(look);
      begun.add(m);
      if (!V.active || V.gen !== mine) return;
      toldAt = Date.now();
      break; // look again: more may have arrived meanwhile
    }
    if (said) continue;
    // one short line now and then about what it does (a switch, off by default)
    const doing = V.works && !mouthShut && pref('voiceProgress') && Date.now() - toldAt > (globalThis.__ocmVoiceProgress ?? PROGRESS_MS) ? doingNow(msgs.at(-1)) : '';
    if (doing && doing !== told) {
      deafen();
      show('speaking', `${doing}…`);
      await say([{ text: `${doing}.`, ...replyVoice(chatPersona(conv)) }]);
      if (!V.active || V.gen !== mine) return;
      toldAt = Date.now();
      told = doing;
      continue;
    }
    if (V.held) show('working', V.held.text);
    else if (V.works && !V.partial) show('working', '');
    else if (V.phase === 'working' && !V.partial) show('thinking', '');
    awake(); // a question came up, or it stopped listening: no show() says so
    const allDone = !running && !mouthShut && !ahead && msgs.every((m) => !m.streaming && (spoken.get(m) || 0) >= bodyOf(m).length);
    if (allDone && (msgs.length || (!hooks.sending?.() && ++idle > 20))) break; // (what you said may still be being translated)
    await new Promise((r) => setTimeout(r, 250));
  }
  deafen();
  V.works = false;
  const last = conv.messages[conv.messages.length - 1];
  if (last?.error) {
    toast('The reply failed – voice mode paused', 3500);
    return show('paused', '');
  }
  turn();
}

const bodyOf = (m) => stripChoices(hooks.shownText?.(m) ?? wordsOf(m));
/** Android took the sound (a call, another player, the headphones pulled out), or gave it back: it showed "Speaking" on a lit screen. */
function away(yes) {
  V.away = yes;
  show(yes ? 'paused' : 'speaking', null);
}
/**
 * Says it; when the sound was taken for good, it is over only once you tap.
 * patience: ms the first words may be waited for, for a better intonation (decision 660). onLast: speakParts' own.
 */
async function say(parts, patience = 0, onLast = null) {
  const mine = V.gen;
  const conv = state.current;
  const how = await new Promise((resolve) => {
    speakParts(parts, { rate: Number(pref('ttsRate')) || 1, patience, onHeld: () => away(true), onBack: () => away(false), onLast, onEnd: resolve }).catch(() => resolve('error'));
  });
  if (how !== 'stopped') V.away = false;
  else if (V.active && V.gen === mine && !V.talk) away(true); // no tap of yours stopped it: NeuTTS ends when its sound is taken
  while (V.away && V.active && V.gen === mine && state.current === conv) await new Promise((r) => setTimeout(r, 250));
}

async function start() {
  if (V.active || hooks.isLocked?.()) return;
  if (!canListen()) return toast('Voice input is not available on this device');
  V.inline = canListenLive() && (await micPermission().catch(() => false));
  if (!V.inline) toast('Without the microphone permission, each turn uses Android’s listening screen', 3500);
  hooks.readStop?.(); // a chat being read aloud (decision 616) would come back between the turns
  V.active = true;
  V.silences = 0;
  V.busy = 0;
  V.mine = null;
  ui().hidden = false;
  document.body.classList.add('voice-on');
  $('#vm-who').textContent = chatPersona()?.name || 'Assistant';
  hooks.ambientSync?.(); // the microphone would hear it (decision 613)
  warmVoice(replyVoice(chatPersona())); // decision 655
  // begun beside a reply being written (decision 618): what it says from here on is read, and you can talk to it
  const conv = state.current;
  const at = conv?.messages.findLastIndex((m) => m.role === 'assistant' && m.streaming) ?? -1;
  if (state.runs.has(conv?.id) && at >= 0) {
    const m = conv.messages[at];
    show('thinking', '');
    return void follow(conv, at, (V.gen = (V.gen || 0) + 1), [m, bodyOf(m).length]);
  }
  turn();
}
function end() {
  V.gen = (V.gen || 0) + 1;
  V.active = V.away = false;
  V.live?.stop();
  V.held = null;
  deafen();
  stopSpeaking();
  ui().hidden = true;
  document.body.classList.remove('voice-on');
  hooks.ambientSync?.();
  show('idle', '');
}
hooks.startVoice = start;
// the app lock lies over a page that goes on: nobody in front of it is heard as you, and no reply is read out (decision 621)
hooks.locked = () => V.active && end();

$('#vm-orb').onclick = () => {
  const speaks = V.phase === 'speaking' || V.away; // (its sound was taken: "Paused" is shown, the rest waits)
  // it may have begun to work in steps since: that is not stopped by a tap
  if (V.away) V.works = state.runs.has(state.current?.id) && inSteps(state.current.messages.findLast((m) => m.role === 'assistant'));
  V.away = false;
  // an agent works (decision 618): a tap means "listen to me" – work of many minutes ends on "stop", not on a tap
  if (V.works && state.runs.has(state.current?.id)) {
    V.silences = 0;
    V.busy = 0;
    if (V.partial) return V.work?.stop(); // send what was heard so far
    if (V.held) return;
    if (!V.inline) {
      // Android's listening screen: the voice stops before it, and says nothing until you have spoken (it heard itself as you)
      if (V.screen) return;
      const conv = state.current;
      V.screen = V.talk = true;
      stopSpeaking();
      return void listen()
        .then((t) => heard(conv, String(t || '').trim()), () => {})
        .finally(() => (V.screen = V.talk = false));
    }
    V.asked = false;
    V.talk = true;
    if (speaks) stopSpeaking();
    return;
  }
  if (speaks) {
    V.gen++;
    stopSpeaking();
    if (state.runs.has(state.current?.id)) stopStream();
    V.silences = 0;
    return turn();
  }
  if (V.phase === 'listening') return V.live?.stop(); // send what was heard so far
  if (V.phase === 'paused') {
    V.silences = 0;
    return turn();
  }
};
$('#vm-end').onclick = end;
document.addEventListener('visibilitychange', () => document.hidden && V.active && (V.phase === 'listening' && V.live?.stop(), deafen()));

export { start as startVoiceMode, end as endVoiceMode };
