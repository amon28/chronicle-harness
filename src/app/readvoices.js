// Which voice reads what (decision 613): the narrator's for the narration of a roleplay reply, each character's own for
// what they say. Only where more than one voice was picked – everything else is read in one voice, as it always was.
import { canSpeak, listVoices, speak, speechText } from '../speech.js';
import { lookGender, speakersOf, usesQuotes, voicedParts } from '../speakers.js';
import { stripChoices } from '../choices.js';
import { cleanVoice } from '../voicetag.js';
import { NEUTTS } from '../neutts.js';
import { guessMood } from '../rpmoods.js';
import { chatPersona, convIsRp, el, hooks, personaById, pref, toast } from './core.js';
import { wordsOf } from '../notices.js';

const voiceNow = (v) => ({ voice: v?.name || null, engine: v?.engine || null });
/** The voice a persona's replies are read in: its own, else the one in Settings › Voice. → { voice, engine } */
export function replyVoice(who) {
  const v = who?.voice;
  return { voice: v?.name || (v?.engine ? null : pref('ttsVoice')) || null, engine: v?.engine || pref('ttsEngine') || null };
}
const speakerOf = (conv, msg) => personaById(msg.personaId) || chatPersona(conv);
const same = (a, b) => a.voice === b.voice && a.engine === b.engine;

/** Who can speak in this reply, and how each sounds – or null when one voice reads all of it. */
function castOf(conv, msg, dialogueOnly) {
  if (!convIsRp(conv)) return null;
  const me = speakerOf(conv, msg);
  const own = replyVoice(me);
  const lead = chatPersona(conv);
  const picked = cleanVoice(me?.narrator) || cleanVoice(lead?.narrator) || cleanVoice(pref('ttsNarrator'));
  const narrator = picked ? voiceNow(picked) : own;
  const voices = new Map();
  const people = [];
  for (const p of hooks.storyPeople?.(conv) || []) {
    if (p.kind === 'lore') continue;
    const look = p.kind === 'cast' ? p.row?.words : p.persona?.look?.words || p.row?.words;
    people.push({ key: p.key, names: p.names, g: lookGender(look) });
    // you, and someone without a voice of their own: the character whose reply it is says it
    const v = p.kind === 'cast' ? cleanVoice(p.row?.voice) : p.kind === 'char' && !p.persona.voice ? cleanVoice(p.row?.voice) : null;
    voices.set(p.key, v ? voiceNow(v) : p.kind === 'char' ? replyVoice(p.persona) : own);
  }
  const self = `p:${me?.id}`;
  const mine = voices.get(self) || own;
  if ([...(dialogueOnly ? [] : [narrator]), ...voices.values()].every((v) => same(v, mine))) return null;
  return { people, self, voiceOf: (key) => (key == null ? (picked ? narrator : mine) : voices.get(key) || mine) };
}

/** Do this chat's replies put speech in quotes? The newest ones tell; `body` is the reply being read. */
export const quotesIn = (conv, body) => usesQuotes(body) || (conv.messages || []).filter((m) => m.role === 'assistant').slice(-6).some((m) => usesQuotes(wordsOf(m)));

/**
 * A reply (or, while it is written, its finished paragraphs) as pieces in their voices, or null when one voice reads it.
 * skip: how much of it was read already, quotes: what was decided for its first part. → { parts, chars, quotes }
 */
export function replyParts(conv, msg, body, { dialogueOnly = false, skipActions = false, skip = 0, quotes } = {}) {
  const c = castOf(conv, msg, dialogueOnly);
  if (!c) return null;
  const q = quotes ?? quotesIn(conv, body);
  const pieces = speakersOf(body, { people: c.people, self: c.self, quotes: q });
  return { ...voicedParts(pieces, c.voiceOf, { dialogueOnly, skipActions, skip }), quotes: q };
}

/**
 * What a roleplay reply shows, told to the voice that can act it out (decision 658): its *actions* are in it, which may not
 * be read. Only what is said in the character's own voice – a narrator, and the others, feel what they say themselves.
 */
export function withMood(conv, msg, body, parts) {
  if (msg.role === 'user' || !convIsRp(conv) || !parts.some((p) => p.engine === NEUTTS)) return parts;
  const me = speakerOf(conv, msg);
  const own = replyVoice(me);
  const expressions = me?.look?.expressions;
  const mood = guessMood(body, expressions);
  return parts.map((p) => (p.engine === NEUTTS ? { ...p, expressions, ...(mood !== 'neutral' && same(p, own) ? { mood } : {}) } : p));
}

/**
 * What is said of a message, and in whose voice: [{ text, voice, engine }], one after the other. Empty: nothing to say.
 * content: only this part of it.
 */
export function partsOf(conv, msg, content = '') {
  if (msg.overview && hooks.overviewParts) return hooks.overviewParts(msg, content); // two voices of its own (decision 619)
  const body = stripChoices(content || (hooks.shownText?.(msg) ?? wordsOf(msg)));
  const mine = msg.role === 'user';
  const o = { dialogueOnly: !mine && !!pref('ttsDialogue') && !!hooks.isRpConv?.(conv, speakerOf(conv, msg)), skipActions: !!pref('ttsSkipActions') };
  let r = mine ? null : replyParts(conv, msg, body, o);
  // no dialogue in it: all of it is read, as with one voice
  if (r && !r.parts.length && o.dialogueOnly) r = replyParts(conv, msg, body, { ...o, dialogueOnly: false }) || null;
  if (r?.parts.length) return withMood(conv, msg, body, r.parts);
  const text = speechText(body, o);
  return text ? withMood(conv, msg, body, [{ text, ...replyVoice(mine ? null : speakerOf(conv, msg)) }]) : [];
}

const label = (v) => `${v.label || v.name.replace(/[-_#]+/g, ' ').trim()}${v.lang ? ` · ${v.lang}` : ''}${v.network ? ' · online' : ''}`;
/**
 * A voice to pick, with a sample: a line that opens to the engine, the voice and ▶. none: what no choice means.
 * The voices are asked for when it is opened. → { box, read() → { name?, engine?, label? } or undefined }
 */
export function voicePick({ title, value, none, sample, onChange }) {
  const box = el('details', 'voice-pick');
  const sum = el('summary', null, `🔊 ${title} `);
  const now = el('span', 'dim');
  sum.append(now);
  const engine = el('select', 'field vp-engine');
  engine.setAttribute('aria-label', `${title}: engine`);
  const voice = el('select', 'field vp-voice');
  voice.setAttribute('aria-label', `${title}: voice`);
  const test = el('button', 'ghost-btn small vp-test', '▶ Sample');
  test.type = 'button';
  const status = el('p', 'hint vp-status');
  box.append(sum, engine, voice, test, status);
  box.hidden = !canSpeak();
  const v = cleanVoice(value) || {};
  // what is picked is there from the start: a list filled later is no change of yours (the editor asks before it closes)
  engine.append(new Option(none, ''));
  if (v.engine) engine.append(new Option(v.engine, v.engine));
  engine.value = v.engine || '';
  voice.append(new Option(v.engine ? 'The engine’s default voice' : none, ''));
  if (v.name) voice.append(new Option(v.label || v.name, v.name));
  voice.value = v.name || '';
  const say = () => {
    test.hidden = !voice.value && !engine.value;
    const o = voice.selectedOptions[0];
    now.textContent = voice.value ? `– ${o?.textContent || voice.value}` : engine.value ? `– ${engine.selectedOptions[0]?.textContent}` : `– ${none}`;
  };
  say();
  let turn = 0;
  const fill = async (eng, name) => {
    const mine = ++turn;
    status.textContent = 'Loading voices…';
    try {
      const r = await listVoices(eng || null);
      if (mine !== turn) return;
      if (engine.options.length < 3 || !engine.dataset.full) {
        engine.replaceChildren(new Option(none, ''), ...r.engines.filter((e) => e.name !== 'browser').map((e) => new Option(e.label || e.name, e.name)));
        if (eng && ![...engine.options].some((o) => o.value === eng)) engine.append(new Option(`${eng} (not on this phone)`, eng));
        engine.dataset.full = '1';
        engine.value = eng || '';
      }
      const list = [...r.voices].sort((a, b) => !!b.own - !!a.own || a.network - b.network || String(a.lang).localeCompare(b.lang) || a.name.localeCompare(b.name));
      voice.replaceChildren(new Option(eng ? 'The engine’s default voice' : none, ''), ...list.map((x) => new Option(label(x), x.name)));
      if (name && !list.some((x) => x.name === name)) voice.append(new Option(`${v.label || name} (not found)`, name));
      voice.value = name || '';
      status.textContent = r.error || (list.length ? `${list.length} voices` : 'This engine reports no separate voices – it uses its default.');
    } catch (e) {
      if (mine === turn) status.textContent = e.message || 'Could not load voices';
    }
    say();
  };
  const read = () => cleanVoice({ name: voice.value, engine: engine.value, label: voice.value ? voice.selectedOptions[0]?.textContent?.split(' · ')[0] : '' });
  box.addEventListener('toggle', () => box.open && !engine.dataset.full && fill(engine.value, voice.value));
  engine.addEventListener('change', async () => {
    say();
    onChange?.(cleanVoice({ engine: engine.value }));
    await fill(engine.value, '');
  });
  voice.addEventListener('change', () => {
    say();
    onChange?.(read());
  });
  test.onclick = () => {
    const r = read();
    const words = typeof sample === 'function' ? sample() : sample;
    speak(words, { ...(r ? voiceNow(r) : replyVoice(null)), rate: Number(pref('ttsRate')) || 1 }).catch((e) => toast(e.message || 'Could not play it'));
  };
  return { box, read };
}
