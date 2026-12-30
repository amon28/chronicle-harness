// How often a roleplay draws pictures (decision 754). The model is told with each reply whether a picture is due, and the
// app holds to it: a picture tag before its turn that nobody asked for is taken out of the reply. The count is worked out
// from the messages every time and never kept, so a swipe, a new try or a deleted reply cannot upset it. Pure.
import { scanTags, tagOf } from './rppics.js';
import { roundWords, wordsOf } from './notices.js';
import { stripChoices } from './choices.js';
import { lastWords, withLastWords } from './acp.js';

/** 'fit': when the model finds it fitting (nothing is counted, held back or said); a number: at the latest every so many replies; 'ask': only when you ask. */
export const PIC_EVERY = ['fit', '1', '3', '5', '10', 'ask'];
/** The chat's own choice, else the one in Settings. (a chat file can hold anything) */
export const everyOf = (own, all) => [own, all].find((v) => PIC_EVERY.includes(v)) || 'fit';

const saidIn = (m) => [...(m?.rounds || []).map((r) => r?.content), m?.content].filter((t) => typeof t === 'string');
const pictures = (text) => (text.includes('![') ? scanTags(text).map((t) => tagOf(t.cap, t.prompt)).filter((t) => t && !t.scene) : []);
export const hasPicture = (m) => saidIn(m).some((t) => pictures(t).length > 0);
/** A command an agent answered itself (/usage): no reply of the story. */
const commanded = (m, before) => !!m.acpParts && before?.role === 'user' && /^\/(?:compact|context|usage|cost|clear|status)(?:\s|$)/i.test(String(before.content || '').trim());
/** A reply of the story: no greeting, nothing the app wrote beside it (a command's output, a review, a recap, a picture you made…), not one that failed or is empty. */
const isReply = (m) => m?.role === 'assistant' && !m.streaming && !m.greeting && !m.error && !m.shellOut && m.reviewOf === undefined && !m.overview && !m.recap && !m.imagined && !m.acpAside && !!(wordsOf(m).trim() || (m.rounds || []).some((_, i) => roundWords(m, i).trim()));

/** The replies in a row without a picture before message i, back to the last one that has one; counted to `enough`. */
export function repliesSince(messages, i, enough = Infinity) {
  let n = 0;
  for (let k = i - 1; k >= 0 && n < enough; k--) {
    const m = messages[k];
    if (m?.role !== 'assistant' || m.greeting || m.streaming) continue;
    if (hasPicture(m)) break;
    if (isReply(m) && !commanded(m, messages[k - 1])) n++;
  }
  return n;
}
/** Is a picture due in the reply at message i? It stays due until one came. */
export const isDue = (every, messages, i) => every !== 'ask' && every !== 'fit' && repliesSince(messages, i, Number(every) - 1) >= Number(every) - 1;

// Words that ask for a picture. Rather one too many: they only let through a picture the model wrote, they draw none.
// (stems with a word's beginning before them; the scripts at the end write without spaces or put letters in front)
const ASKS = new RegExp(
  '(?<![\\p{L}\\p{N}])(?:' +
    [
      '(?<!(?:big|whole|(?:get|got) the|(?<!can )i) )pictures?(?![\\p{L}]|[- ]perfect)|(?:pa-?)?pics?(?![\\p{L}])|papicture|photo(?!ns?(?![\\p{L}])|syn|grapher)|self(?:ie|y(?![\\p{L}]))|nudes?(?![\\p{L}])|polaroid|screenshot|snapshot|(?:a|another|me)\\s+snap(?![\\p{L}])|snap\\s+(?:a|one|me|the|us)(?![\\p{L}])(?!\\s+(?:twigs?|locks?|branch|sticks?|necks?|books?|lid|case|door|reins)(?![\\p{L}]))|(?<!spitting |mirror |self-)images?(?![\\p{L}]|\\s+conscious)(?<!the image(?=\\s+of\\s))|sketch(?!y)|portrait|illustrat|visuali[sz]e|painting\\s+of|doodle',
      // "let me have a look", "I wanna see you!", "turn your camera on"
      '(?:(?:let|give)\\s+(?:me|us)|gimme|lemme|(?:can|could|may)\\s+(?:i|we))\\s+(?:(?:have|get|take)\\s+)?(?:a|another)\\s+(?:\\p{L}+\\s+)?(?:look|peek|glimpse)(?![\\p{L}])(?!\\s+at\\s+(?:the|that|this|it)(?![\\p{L}]))|(?:want\\s+to|wanna|(?:like|love)\\s+to)\\s+see\\s+(?:(?:you|that|it|this)(?=\\s*(?:[.!?…~]|$)|\\s+(?:in|wearing|naked)(?![\\p{L}]))|your\\s+(?:face|body|outfit|clothes|dress|room|smile)(?![\\p{L}])|(?:what|how)\\s+you)|send\\s+(?:me\\s+|us\\s+)?something|(?:turn|switch)\\s+(?:on\\s+)?(?:(?:your|the)\\s+)?(?:cam|camera|webcam|video)(?![\\p{L}])|video\\s*(?:call|chat)|facetime|how\\s+(?:do|does)\\s+(?:you|he|she|they|it)\\s+look(?![\\p{L}])|render\\s+(?:this|that|the|a)\\s+(?:scene|moment|view)',
      'drawings?(?!\\s+(?:near|close|back|away|to)(?![\\p{L}]))|(?<!(?:^|[^\\p{L}])(?:i|we|he|she|they)\\s)paint\\s+(?:me|us|a|an|the|it|him|her|them|this|that)(?![\\p{L}])|what\\s+(?:do|does|did|would)\\s.{1,30}\\slook\\s+like(?![\\p{L}])',
      "(?<!(?:^|[^\\p{L}])(?:i|we|he|she|they|an?|the)\\s)draw(?![\\p{L}])(?!\\s+(?:(?:my|your|his|her|their|the|an?)\\s+)?(?:(?:deep|long|slow|sharp|shaky)\\s+)?(?:swords?|blades?|dagger|knife|guns?|pistol|weapons?|bow|breath|curtains?|bath|near|close|back|away|attention|strength|lots|cards?|straws?|water|blood|lines?|conclusions?|cloak|coat|hood|nearer|on)(?![\\p{L}]))(?!\\s+(?:me|you|him|her|them|us)\\s+(?:close|closer|near|nearer|back|away|against|towards?|into)(?![\\p{L}]))",
      'show\\s+(?:me|us|yourself)(?![\\p{L}])(?!\\s+(?:the\\s+(?:way|door|exit)|where|how\\s+to|out|around|mercy|(?:some|any|a\\s+little)\\s+respect|respect)(?![\\p{L}]))|(?:let|lemme)\\s+(?:me\\s+|us\\s+)?see(?![\\p{L}])(?!\\s*(?:\\.\\.|…)|\\s+(?:if|whether|your\\s+hands|what\\s+(?:the|this|we|i|happens))(?![\\p{L}]))|can\\s+i\\s+see(?![\\p{L}])(?!\\s+(?:\\p{L}+\\s+){1,3}(?:tomorrow|tonight|later|again|soon|id)(?![\\p{L}]))|send\\s+(?:me\\s+|us\\s+)?(?:a|an|another|one)\\s+(?:look|view|peek|glimpse|shot)(?![\\p{L}])',
      'foto(?!syn|n(?![\\p{L}]))|fotit|fotk|zdjęci|zdjeci|obraz(?!i|a|ov)|obrazach|obrázek|obrázk|narysuj|namaluj|rysun|nakresli|pokaż|pokaz\\s+(?:mi|nam)(?![\\p{L}])|ukaž|bild(?:er|es|chen)?(?![\\p{L}])|billede|bilde(?![\\p{L}])|zeichn|(?<!ich )zeige?(?![\\p{L}])|zeigst|(?:kann|darf)\\s+ich\\s.{0,20}sehen|lass\\s+(?:mich|mal|uns)\\s.{0,12}sehen|knips|malst|mal\\s+(?:mir|uns|mich)(?![\\p{L}])|afbeelding|plaatje|kiekje|schets|tekening|teken(?![\\p{L}])|laat\\s.{0,20}zien|visa\\s+mig|vis\\s+m[ei]g|rita\\s+(?:mig|en|ett)(?![\\p{L}])|tegn\\s+(?:m[ei]g|en|et)(?![\\p{L}])',
      'im[aá]ge(?:n|m)|imágenes|imagens|dib[uú]j|desen|disegn|immagin[ei](?![\\p{L}])|dessin|peins|p[ií]nta(?:me|la|lo)(?![\\p{L}])|mu[eé]stra(?!\\s+respeto)|d[eé]jame\\s+ver|quiero\\s+verte|ens[eé][ñn]a|(?<!(?:la|una) )mostra|m[oó]strame|(?<!(?:je|il|elle|on|la|ma|ta|sa|une) )montre|laisse-moi\\s+(?:te\\s+)?voir|fais(?:[-\\s]moi)?\\s+voir|fammi\\s+vedere|autoscatt|ritrai|deixa\\s+(?:eu|me)\\s+ver|retr[aá]t|poz[ăe](?![\\p{L}])|arată',
      'litrato|larawan|piktyur|drowing|iguhit|guhit|patingin|pakita|ipakita|pasilip|silip|gambar(?!an)|potret|lukis|lihat\\s+(?:dong|donk|sini)|tunjuk|perlihat|tasve?er|dikhao',
      'fotoğraf|resim|resm(?!en(?![\\p{L}]))|çiz|göster|ảnh|hình(?!\\s+(?:như|dung|phạt|thức|thành)(?![\\p{L}]))|chụp|vẽ(?![\\p{L}])|cho\\s+(?:\\p{L}+\\s+)?xem(?![\\p{L}])|kuva|kuvi[ao]|piirrä|näytä|rajzol|mutasd|kép(?:e|et|ek)?(?![\\p{L}])',
      'фот(?!он)|картин|пикч|рису|нарису|селф|покаж|снимок|снимк|изображен|изобрази|малю(?!с)|намалю|світлин|φωτ[οό](?!ν)|εικ[όο]ν|ζωγρ[αά]φ|δείξε|σέλφι',
    ].join('|') +
    ')|(?<=(?:^|[.!?…*"“”»)\\n])\\s*)show(?![\\p{L}])(?!\\s+(?:me|us|yourself|up|off|some|no|mercy|respect|(?:him|her|them)\\s+(?:in|out|to|the\\s+way|around))(?![\\p{L}]))|写真|写メ|画像|絵(?!本|文字|馬)|自撮|描いて|描き|描け|見せ[てろなよい]|イラスト|スケッチ|撮って|照片|相片|图片|圖片|图像|[张張][图圖]|(?<![映計计漫動动企录録])[画畫](?!面|期|策)|自拍|给我看|給我看|看看你|拍[张張个個一]|사진|그림(?!자)|셀카|셀피|그려\\s*[줘주봐라달]|보여\\s*[줘주달]|صور|ارسم|رسمة|سيلفي|أرني|وريني|تصو[يی]ر|عکس|نقاشی|फोटो|फ़ोटो|तस्वीर|चित्र|सेल्फी|दिखा|ছবি|ফটো|படம்|ఫోటో|รูป|(?<!ส|คุณ|สุข|อิสร|มิตร)ภาพ|เซลฟี่|วาด|ถ่าย|תמונ|צייר|סלפי|תראה לי|תראי לי|[📷📸🤳🖼🎨]',
  'iu',
);
/** (of a very long message its beginning and its end) */
export const asksPicture = (text) => {
  const s = String(text || '');
  return ASKS.test(s.length > 8000 ? `${s.slice(0, 4000)}\n${s.slice(-4000)}` : s);
};
// “one more”, said right after a picture
const MORE = /(?<![\p{L}\p{N}])(?:another|more|again|noch\s+(?:ein|mal)|otr[ao]|outra|mais|encore|une\s+autre|un['’]altra|ancora|jeszcze|nog\s+(?:een|eentje)|en\s+till|ещ[ёе]|isa\s+pa|ulit|lagi)(?![\p{L}])|もう[一1]|もっと|再[来來]|또|하나\s*더/iu;

const TURNS = 3; // a photo you asked for may come a little later (“give me a minute”): not only in answer to your last words
/**
 * What you said that the reply at message i may answer. asked: you asked for a picture, and it has not come – in a group
 * each one may still send theirs in their first reply. mark: can the model's own "asked:" be true? Not once your last
 * words were answered with a picture (▶, a group's Auto), or when you said nothing at all.
 */
function wanted(messages, i) {
  const own = messages[i];
  const steers = (own?.rounds || []).filter((r) => r?.steer && !r.auto); // added while it was written
  if (own?.picAsk || steers.some((r) => asksPicture(r.steer))) return { asked: true, mark: true };
  let mark = own?.picAsk === false || steers.length > 0; // /guide in words the app does not know
  let turns = 0;
  let yours = false;
  let came = false;
  let spoke = false;
  let more = false;
  for (let k = i - 1; k >= 0; k--) {
    const m = messages[k];
    if (m?.role === 'user') {
      if (m.fromApp || m.hidden) continue;
      if (!yours && ++turns > TURNS) break;
      yours = true;
      const answered = came && (turns > 1 || spoke);
      if (turns === 1) mark ||= !answered;
      if (answered) break;
      if (asksPicture(m.content) || asksPicture(m.tr?.text)) return { asked: true, mark };
      if (turns === 1 && String(m.content || '').length < 200 && MORE.test(m.content)) more = true;
    } else if (m?.role === 'assistant' && !m.greeting && !m.streaming) {
      yours = false;
      spoke ||= m.personaId === own?.personaId;
      if (!hasPicture(m)) continue;
      if (more && turns === 1) return { asked: true, mark };
      came = true;
    }
  }
  return { asked: false, mark };
}
export const askedFor = (messages, i) => wanted(messages, i).asked;
export const markFits = (messages, i) => wanted(messages, i).mark;
/** For the reply at message i: { due, asked, mark } */
export const turnAt = (every, messages, i) => ({ due: isDue(every, messages, i), ...wanted(messages, i) });

/**
 * "asked: …" at the start of a caption: how the model says that you asked for this one. → { asked, cap }. Also as models write
 * it: "**asked:** …", "(asked) …", "asked - …", or before the words of the description.
 */
const MARK = /^[\s*_"“'(]*((?:photo|selfie|pic)[\s:\-–—*_"“'(]*)?asked(?:\s+for)?(?:["”'*_]*\s*[:：]\s*["”'*_)]*\s*|["”'*_)]+\s*[:：]?\s*|\s+[-–—]\s+|\s+(?=(?:photo|selfie|pic)\s*:))/i;
function splitMark(cap) {
  const m = MARK.exec(cap);
  return m ? { asked: true, cap: (m[1] ? 'photo: ' : '') + cap.slice(m[0].length) } : { asked: false, cap };
}
const markedWords = (prompt) => /^\s*asked\s*[:：]\s*/i.exec(prompt)?.[0].length || 0;
/** Where a tag begins at the end of the text that is not closed, or -1. live: also one that is only begun. */
function openTag(text, live) {
  if (live && /(?:^|\s)!$/.test(text)) return text.length - 1;
  const at = text.lastIndexOf('![');
  const m = at < 0 ? null : /^!\[([^\]\n]{0,200})(\](?:\(\s*([^\n]*))?)?$/.exec(text.slice(at));
  if (!m) return -1;
  const inner = m[3]?.toLowerCase();
  if (!inner) return live || m[2] !== ']' ? at : -1; // ("![a cat]" may be words)
  return 'imagine:'.startsWith(inner.replace(/\s+/g, '')) || /^imagine\s*:/.test(inner) ? at : -1;
}
/** What is left when a tag goes from between these two → [before, after]: no empty paragraph, list row or pair of marks. first: nothing was said before it. */
const MIRROR = { '“': '”', '„': '“', '«': '»', '(': ')', '[': ']' };
const FENCE = /^[ \t>]*(?:`{3,}|~{3,})/gm;
function close(before, after, first) {
  // the marks, brackets or code fence that held nothing else
  for (;;) {
    const m = /(?:^|[\s>*_~"“(])([*_~]{1,3}|["“„«([`])$/.exec(before);
    const end = m && (MIRROR[m[1]] || [...m[1]].reverse().join(''));
    if (!m || !after.startsWith(end) || /^[\p{L}\p{N}*_~(]/u.test(after.slice(end.length))) break;
    before = before.slice(0, -m[1].length);
    after = after.slice(end.length);
  }
  const opens = /(?:^|\n)[ \t>]*(?:`{3,}|~{3,})[^\n`]*\n\s*$/.exec(before);
  const shuts = opens && before.match(FENCE).length % 2 && /^\s*\n[ \t>]*(?:`{3,}|~{3,})[ \t]*(?=\n|$)/.exec(after);
  if (shuts) {
    before = before.slice(0, opens.index + (before[opens.index] === '\n' ? 1 : 0));
    after = after.slice(shuts[0].length);
  }
  const l = before.slice(before.lastIndexOf('\n') + 1);
  const r = /^[^\n]*/.exec(after)[0];
  const pair = l.trim() && /^[*_~"“]+$/.test(l.trim()) && [...l.trim()].reverse().join('').replace('“', '”') === r.trim();
  if (pair || (!r.trim() && /^\s*(?:[>+*-]|\d+[.)])\s*$/.test(l))) {
    before = before.slice(0, before.length - l.length);
    after = after.slice(r.length);
  }
  if (!after) return [before, after]; // (more may follow it: while it is written, or in an agent's next part)
  const words = before.trimEnd();
  const a = before.slice(words.length);
  const b = /^\s*/.exec(after)[0];
  const lines = (s) => s.split('\n').length - 1;
  const inset = (s) => s.slice(s.lastIndexOf('\n') + 1); // what follows keeps its place in a list
  if (/^[*_~"”»)\]]+(?=$|[\s.,;:!?…])/.test(after)) return [words, after]; // it stood last in *…*, "…" or (…): these close as before
  if (/(?:^|\s)[*_~"“„«([]+$/.test(before)) return [before, after.trimStart()]; // …or first
  let gap = ' ';
  if (lines(a) || lines(b)) gap = '\n'.repeat(Math.min(2, Math.max(lines(a), lines(b)))) + inset(lines(b) ? b : a);
  else if (!words || (!b && /^[.,;:!?…)]/.test(after))) gap = '';
  return [!before && first ? '' : words + gap, after.slice(b.length)];
}

/**
 * The pictures of one reply, its texts passed through in order. due: the first one may stay; asked: all of them; ok: the keys
 * of those that are settled (there before Continue, or marked as asked for); mark: may the model's "asked:" be believed?
 * Scenes always pass and are not counted.
 */
export function picGate({ due = false, asked = false, ok = [], mark = true } = {}) {
  const gate = { n: 0, ok: new Set(Array.isArray(ok) ? ok : []), out: null };
  let said = false;
  gate.pass = (text, { live = false } = {}) => {
    const s = String(text || '');
    if (!s.includes('![') && !(live && s.endsWith('!'))) return (said ||= !!s.trim()), s;
    let done = '';
    let rest = s;
    let from = 0; // where `rest` begins in s
    for (const t of scanTags(s)) {
      let before = done + s.slice(Math.min(from, t.at), t.at);
      const ahead = /(?:^|\n)[ \t>]*[*_]*asked[*_]*\s*[:：][ \t*_]*$/i.exec(before); // the mark on the line before the tag, or in front of it
      const { asked: named, cap } = splitMark(t.cap);
      const skip = markedWords(t.prompt);
      const marked = named || skip > 0 || !!ahead;
      const tag = tagOf(cap, t.prompt.slice(skip));
      if (ahead) before = before.slice(0, ahead.index + (before[ahead.index] === '\n' ? 1 : 0));
      const raw = skip ? s.slice(t.at, t.end).replace(/(\(\s*imagine\s*:\s*)asked\s*[:：]\s*/i, '$1') : s.slice(t.at, t.end);
      if (!tag || tag.scene || asked || (marked && mark) || gate.ok.has(tag.key) || (due && !gate.n)) {
        if (tag && !tag.scene) gate.n++;
        if (marked && mark && tag) gate.ok.add(tag.key);
        done = before + (marked ? `![${cap}${raw.slice(2 + t.cap.length)}` : raw);
        rest = s.slice(t.end);
      } else {
        gate.out ||= tag;
        [done, rest] = close(before, s.slice(t.end), !said);
      }
      from = s.length - rest.length;
    }
    const at = openTag(rest, live);
    const cap = at < 0 ? '' : /^!\[?([^\]\n]*)/.exec(rest.slice(at))[1];
    if (at >= 0 && (live || !(asked || (due && !gate.n) || (mark && splitMark(cap).asked) || /^scene\s*(?:[:\-–—]|$)/i.test(cap)))) rest = rest.slice(0, at);
    said ||= !!(done + rest).trim();
    return done + rest;
  };
  return gate;
}

/** The words that stand for a picture that was all of a reply: an empty reply would count as a failed one. */
const inWords = (tag) => `*${(tag.caption || tag.prompt.slice(0, 120)).replace(/\*/g, '')}*`;
const blank = (t) => !stripChoices(t).trim();
/** A finished (or cut off) reply without the pictures that were not due, in place. */
export function holdPictures(msg, { due, asked, mark }) {
  const gate = picGate({ due, asked, mark, ok: msg.picOk });
  if (msg.acpParts) {
    const had = !blank(lastWords(msg.acpParts));
    for (const p of msg.acpParts) if (p.t === 'text' && !p.app) p.s = gate.pass(p.s);
    const left = lastWords(msg.acpParts);
    if (had && gate.out && blank(left)) msg.acpParts = withLastWords(msg.acpParts, [inWords(gate.out), left].filter(Boolean).join('\n'));
  }
  // (an agent's words are made from its parts again; carried on by another model they are not)
  const words = picGate({ due, asked, mark, ok: [...gate.ok] });
  for (const r of msg.rounds || []) if (r.content) r.content = words.pass(r.content);
  const now = words.pass(msg.content);
  if (now !== (msg.content || '')) msg.content = words.out && !blank(msg.content) && blank(now) ? [inWords(words.out), now.trim()].filter(Boolean).join('\n') : now;
  if (words.ok.size) msg.picOk = [...words.ok];
}
/** The reply goes on (Continue, Resume): what is in it now stays – it was decided, or you wrote it. */
export function settlePictures(msg) {
  const keys = new Set([...(Array.isArray(msg.picOk) ? msg.picOk : []), ...saidIn(msg).flatMap(pictures).map((t) => t.key)]);
  if (keys.size) msg.picOk = [...keys];
}
/** “When it fits”: every picture stays. Only the model's "asked:" goes: it was told to write it before the setting was changed. */
export function dropMarks(msg) {
  const all = picGate({ asked: true });
  for (const p of msg.acpParts || []) if (p.t === 'text' && !p.app) p.s = all.pass(p.s);
  for (const r of msg.rounds || []) if (r.content) r.content = all.pass(r.content);
  if (msg.content) msg.content = all.pass(msg.content);
}
