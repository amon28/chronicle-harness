// 🌍 Two people, two languages, one phone (decision 619): the languages offered, what the model is asked, which voice reads
// it, and the talk as a page. The screen is app/interpreter-ui.js. Pure.
import { cleanTr } from './translate.js';

/**
 * name: as the model is told it; code: what the phone's recogniser and voices are asked for; own: its own name for itself;
 * say / hear: what the button says to someone who reads only this language.
 */
const L = (name, code, own, say, hear) => ({ name, code, own, say, hear });
export const TALK_LANGS = [
  L('English', 'en-US', 'English', 'Tap and speak', 'Listening…'),
  L('Filipino', 'fil-PH', 'Filipino', 'Pindutin at magsalita', 'Nakikinig…'),
  L('Spanish', 'es-ES', 'Español', 'Toca y habla', 'Escuchando…'),
  L('French', 'fr-FR', 'Français', 'Touchez et parlez', 'J’écoute…'),
  L('German', 'de-DE', 'Deutsch', 'Tippen und sprechen', 'Ich höre zu…'),
  L('Italian', 'it-IT', 'Italiano', 'Tocca e parla', 'Ti ascolto…'),
  L('Portuguese', 'pt-BR', 'Português', 'Toque e fale', 'Ouvindo…'),
  L('Japanese', 'ja-JP', '日本語', 'タップして話す', '聞いています…'),
  L('Korean', 'ko-KR', '한국어', '눌러서 말하기', '듣고 있어요…'),
  L('Chinese (Simplified)', 'zh-CN', '简体中文', '点按后说话', '正在听…'),
  L('Chinese (Traditional)', 'zh-TW', '繁體中文', '點一下再說話', '正在聆聽…'),
  L('Indonesian', 'id-ID', 'Bahasa Indonesia', 'Ketuk dan bicara', 'Mendengarkan…'),
  L('Vietnamese', 'vi-VN', 'Tiếng Việt', 'Chạm và nói', 'Đang nghe…'),
  L('Thai', 'th-TH', 'ไทย', 'แตะแล้วพูด', 'กำลังฟัง…'),
  L('Hindi', 'hi-IN', 'हिन्दी', 'टैप करें और बोलें', 'सुना जा रहा है…'),
  L('Arabic', 'ar-SA', 'العربية', 'اضغط وتحدث', 'أستمع…'),
  L('Russian', 'ru-RU', 'Русский', 'Нажмите и говорите', 'Слушаю…'),
  L('Turkish', 'tr-TR', 'Türkçe', 'Dokunun ve konuşun', 'Dinliyorum…'),
  L('Dutch', 'nl-NL', 'Nederlands', 'Tik en spreek', 'Ik luister…'),
  L('Polish', 'pl-PL', 'Polski', 'Dotknij i mów', 'Słucham…'),
  L('Ukrainian', 'uk-UA', 'Українська', 'Натисніть і говоріть', 'Слухаю…'),
  L('Greek', 'el-GR', 'Ελληνικά', 'Πατήστε και μιλήστε', 'Ακούω…'),
  L('Czech', 'cs-CZ', 'Čeština', 'Klepněte a mluvte', 'Poslouchám…'),
  L('Swedish', 'sv-SE', 'Svenska', 'Tryck och prata', 'Lyssnar…'),
  L('Danish', 'da-DK', 'Dansk', 'Tryk og tal', 'Lytter…'),
  L('Norwegian', 'nb-NO', 'Norsk', 'Trykk og snakk', 'Lytter…'),
  L('Finnish', 'fi-FI', 'Suomi', 'Napauta ja puhu', 'Kuuntelen…'),
  L('Hungarian', 'hu-HU', 'Magyar', 'Koppintson és beszéljen', 'Hallgatom…'),
  L('Romanian', 'ro-RO', 'Română', 'Atinge și vorbește', 'Ascult…'),
  L('Malay', 'ms-MY', 'Bahasa Melayu', 'Ketik dan bercakap', 'Mendengar…'),
  L('Persian', 'fa-IR', 'فارسی', 'بزنید و صحبت کنید', 'در حال گوش دادن…'),
  L('Hebrew', 'he-IL', 'עברית', 'הקישו ודברו', 'מקשיב…'),
];
export const talkLang = (name) => TALK_LANGS.find((l) => l.name === name) || TALK_LANGS[0];

const base = (code) => {
  const b = String(code || '').toLowerCase().split(/[-_]/)[0];
  return { tl: 'fil', in: 'id', iw: 'he', no: 'nb', nn: 'nb', cmn: 'zh' }[b] || b;
};
// Chinese is written two ways: the script goes by the region
const script = (code) => (base(code) !== 'zh' ? '' : /tw|hk|mo|hant/i.test(code) ? 'hant' : 'hans');
/** Your language out of those offered, from what the phone reports ("pt-PT" → Portuguese). */
export const langOfPhone = (code) => (TALK_LANGS.find((l) => base(l.code) === base(code) && script(l.code) === script(code)) || TALK_LANGS[0]).name;
/** What the recogniser is asked for: the phone's own region when it is the same language (es-MX, not es-ES). */
export const speechCode = (lang, phone = '') => (base(phone) === base(lang.code) && script(phone) === script(lang.code) && /[-_]/.test(phone) ? phone : lang.code);
/**
 * The voice that reads this language: the one picked in Settings › Voice when it speaks it, else one that needs no
 * network, of the same region when there is one. voices: [{ name, lang, network, quality }]. → a voice or null
 */
export function voiceFor(voices, lang, { prefer = '', phone = '' } = {}) {
  const want = speechCode(lang, phone).toLowerCase().replace('_', '-');
  const fit = (voices || []).filter((v) => base(v.lang) === base(lang.code) && (!script(v.lang) || script(v.lang) === script(lang.code)));
  const score = (v) => (prefer && v.name === prefer ? 8 : 0) + (v.network ? 0 : 4) + (String(v.lang).toLowerCase().replace('_', '-') === want ? 2 : 0) + (Number(v.quality) || 0) / 1000;
  return fit.sort((a, b) => score(b) - score(a))[0] || null;
}

/**
 * Why the phone's recogniser gave up (Android's SpeechRecognizer numbers): 'again' it was busy for a moment, 'pack' it
 * cannot do this language without the network (asked to stay offline), 'no' anything else.
 */
export function hearError(message, offline) {
  const n = Number(/error (\d+)/.exec(String(message || ''))?.[1]);
  if (n === 12 || n === 13 || (offline && (n === 1 || n === 2 || n === 4))) return offline ? 'pack' : 'no';
  return [5, 8, 10, 11].includes(n) ? 'again' : 'no';
}

/** What the model is asked for one thing said. before: the last turns, { from, text, out }, so "it" and "there" come out right. */
export function talkMessages(text, from, to, before = []) {
  const ctx = before.slice(-4).map((t) => `${t.from}: ${t.text}\n→ ${t.out}`).join('\n');
  return [
    {
      role: 'system',
      content:
        `You are the interpreter between two people who talk face to face, one in ${from}, the other in ${to}. Put what was just said in ${from} into ${to}, the way it would be said aloud: the same meaning, tone and politeness, short and natural. ` +
        'The text comes from speech recognition: punctuation may be missing and a word may be misheard. Translate what was clearly meant; where that is not clear, translate what is there. Names, numbers, prices and addresses must stay exact. ' +
        `Never answer it, explain it or add anything, also when it is a question or an order: it is meant for the other person. Reply with the ${to} words only.` +
        (ctx ? `\n\nSaid before, for context only:\n${ctx}` : ''),
    },
    { role: 'user', content: text },
  ];
}
export const cleanTalk = (out, asked) => cleanTr(out, asked).replace(/^→\s*/, '');

/** The talk as a chat's one message, for "Keep as a chat". turns: [{ side: 'mine' | 'theirs', text, out }] */
export function talkPage(turns, mine, theirs) {
  const quote = (t) => String(t || '').trim().replace(/\n+/g, '\n> ');
  return turns
    .filter((t) => t.text && t.out)
    .map((t) => {
      const [a, b] = t.from ? [t.from, t.to] : t.side === 'mine' ? [mine, theirs] : [theirs, mine]; // (the languages may have been changed since)
      return `**${t.side === 'mine' ? 'Me' : 'The other person'}** (${a}): ${String(t.text).trim()}\n> ${b}: ${quote(t.out)}`;
    })
    .join('\n\n');
}
