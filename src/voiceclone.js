// A voice from a recording (decision 656): what is worked out about the sound, without a page. Sound is one channel of
// samples between -1 and 1, RATE of them a second.
export const RATE = 24000;
/** Seconds: what the engine takes at most, the least that is worth trying, and what sounds most like someone. */
export const LONGEST = 20;
export const LEAST = 2;
export const BEST = 8;

/** The languages a voice can be made in: code, name, what the speech model calls it, and words to read aloud (6 to 9 s),
 *  in each of the manners of neuact.js: calm, lively, sad, angry, soft. The voice copies the manner too (decisions 657, 658). */
export const CLONE_LANGS = [
  ['en', 'English', 'English', 'Last Sunday we walked down to the old harbour, bought some warm bread, and watched the boats come in before the rain began.', 'Wait, you\'re really here? I can\'t believe it! Come in, come in, and tell me everything. I\'ve been looking forward to this all day!', 'I thought you would come back. I waited by the window until it got dark, and then I just… stopped waiting.', 'No. I told you twice, and you did it anyway! Do you have any idea what you\'ve done? Don\'t you dare walk away from me.', 'Shh, come closer. I don\'t want anyone to hear us. There is something I\'ve never told you, and I think you should know.'],
  ['de', 'German', 'German', 'Am Sonntag sind wir zum alten Hafen gegangen, haben frisches Brot gekauft und den Booten zugesehen, bevor der Regen kam.', 'Warte, du bist wirklich da? Ich glaub es nicht! Komm rein, komm rein, und erzähl mir alles. Ich habe mich den ganzen Tag darauf gefreut!', 'Ich dachte, du kommst zurück. Ich habe am Fenster gewartet, bis es dunkel wurde, und dann habe ich… einfach aufgehört zu warten.', 'Nein. Ich habe es dir zweimal gesagt, und du hast es trotzdem getan! Weißt du überhaupt, was du angerichtet hast? Lauf jetzt bloß nicht weg.', 'Psst, komm näher. Ich will nicht, dass uns jemand hört. Es gibt etwas, das ich dir nie erzählt habe, und ich glaube, du solltest es wissen.'],
  ['es', 'Spanish', 'Spanish', 'El domingo bajamos al puerto viejo, compramos pan caliente y vimos llegar los barcos antes de que empezara a llover.', 'Espera, ¿de verdad estás aquí? ¡No me lo puedo creer! Pasa, pasa, y cuéntamelo todo. ¡Llevo todo el día esperando este momento!', 'Pensé que volverías. Esperé junto a la ventana hasta que se hizo de noche, y luego… simplemente dejé de esperar.', 'No. ¡Te lo dije dos veces, y lo hiciste igual! ¿Tienes idea de lo que has hecho? Ni se te ocurra marcharte ahora.', 'Shh, acércate. No quiero que nadie nos oiga. Hay algo que nunca te he contado, y creo que deberías saberlo.'],
  ['fr', 'French', 'French', 'Dimanche, nous sommes descendus au vieux port, nous avons acheté du pain chaud et regardé les bateaux rentrer avant la pluie.', 'Attends, tu es vraiment là ? Je n’y crois pas ! Entre, entre, et raconte-moi tout. J’ai attendu ce moment toute la journée !', 'Je croyais que tu reviendrais. J’ai attendu près de la fenêtre jusqu’à la nuit, et puis… j’ai simplement cessé d’attendre.', 'Non. Je te l’ai dit deux fois, et tu l’as fait quand même ! Tu te rends compte de ce que tu as fait ? N’essaie pas de t’en aller.', 'Chut, approche. Je ne veux pas qu’on nous entende. Il y a quelque chose que je ne t’ai jamais dit, et je crois que tu devrais le savoir.'],
  ['it', 'Italian', 'Italian', 'Domenica siamo scesi al vecchio porto, abbiamo comprato del pane caldo e guardato le barche tornare prima della pioggia.', 'Aspetta, sei davvero qui? Non ci posso credere! Entra, entra, e raccontami tutto. È tutto il giorno che aspetto questo momento!', 'Pensavo che saresti tornato. Ho aspettato alla finestra finché non è calato il buio, e poi… ho smesso di aspettare.', 'No. Te l’ho detto due volte, e l’hai fatto lo stesso! Ti rendi conto di quello che hai combinato? Non provare ad andartene.', 'Shh, vieni più vicino. Non voglio che ci sentano. C’è una cosa che non ti ho mai detto, e credo che dovresti saperla.'],
  ['ko', 'Korean', 'Korean', '지난 일요일에 우리는 오래된 항구까지 걸어가서 따뜻한 빵을 사고, 비가 오기 전에 배들이 들어오는 모습을 바라보았습니다.', '잠깐, 정말 온 거야? 믿을 수가 없어! 어서 들어와서 전부 다 얘기해 줘. 하루 종일 이 순간만 기다렸단 말이야!', '네가 돌아올 줄 알았어. 어두워질 때까지 창가에서 기다렸는데, 그러다가… 그냥 기다리는 걸 그만뒀어.', '아니. 내가 두 번이나 말했는데도 기어이 그렇게 했잖아! 네가 무슨 짓을 했는지 알기나 해? 그냥 가 버릴 생각은 하지도 마.', '쉿, 가까이 와. 다른 사람이 들으면 안 돼. 너한테 한 번도 말하지 않은 게 있는데, 이제는 알아야 할 것 같아.'],
  ['pt', 'Portuguese', 'Portuguese', 'No domingo descemos até o velho porto, compramos pão quente e vimos os barcos chegarem antes de começar a chover.', 'Espera, estás mesmo aqui? Não acredito! Entra, entra, e conta-me tudo. Esperei por este momento o dia inteiro!', 'Pensei que ias voltar. Esperei à janela até escurecer, e depois… simplesmente deixei de esperar.', 'Não. Eu disse-te duas vezes, e fizeste-o na mesma! Tens noção do que fizeste? Nem penses em virar-me as costas.', 'Chiu, chega mais perto. Não quero que ninguém nos ouça. Há uma coisa que nunca te contei, e acho que devias saber.'],
  ['zh', 'Chinese', 'Chinese', '上个星期天，我们走到老港口，买了热乎乎的面包，在下雨之前看着一艘艘小船慢慢开回来。', '等等，你真的来了？我简直不敢相信！快进来，快进来，把一切都告诉我。我可是盼了一整天呢！', '我以为你会回来的。我在窗边一直等到天黑，后来……我就不再等了。', '不行。我跟你说了两遍，你还是那么做了！你知道你都干了些什么吗？你别想就这么走掉。', '嘘，靠近一点。我不想让别人听见。有件事我从来没有告诉过你，我觉得你应该知道。'],
].map(([code, name, asr, calm, lively, sad, angry, soft]) => ({ code, name, asr, read: { lively, calm, sad, angry, soft } }));

const loud = (x, from, to) => {
  let s = 0;
  for (let i = Math.max(0, from); i < to && i < x.length; i++) s += x[i] * x[i];
  return s / Math.max(1, to - from);
};
/** The quietest place near `at` (samples): a cut there is between two words, not in the middle of one. */
export function quietNear(x, at, reach = 0.35 * RATE) {
  const w = Math.round(0.04 * RATE);
  const step = Math.round(0.01 * RATE);
  if (at <= w || at >= x.length - w) return Math.max(0, Math.min(x.length, at));
  let best = at;
  let least = Infinity;
  for (let c = Math.max(w, at - reach); c <= Math.min(x.length - w, at + reach); c += step) {
    const l = (loud(x, Math.round(c - w), Math.round(c + w)) + 1e-9) * (1 + 0.2 * Math.abs(c - at) / reach); // of two as quiet, the nearer one
    if (l < least) {
      least = l;
      best = Math.round(c);
    }
  }
  return best;
}
/** Where the talking starts, in seconds: a little before the first sound that is not the room's. */
export function firstSound(x) {
  const w = Math.round(0.05 * RATE);
  let top = 0;
  for (let i = 0; i < x.length; i += w) top = Math.max(top, loud(x, i, i + w));
  for (let i = 0; i < x.length; i += w) if (loud(x, i, i + w) > top * 0.02) return Math.max(0, i / RATE - 0.15);
  return 0;
}
/**
 * The pitch of a voice (decision 659), as NeuMelody.java hears it: semitones, 50 a second, NaN where there is none.
 */
export function pitchOf(x) {
  const n = Math.floor(x.length / 3);
  const y = new Float32Array(n);
  let top = 0;
  for (let i = 0; i < n; i++) {
    y[i] = (x[3 * i] + x[3 * i + 1] + x[3 * i + 2]) / 3;
    top = Math.max(top, Math.abs(y[i]));
  }
  const rate = RATE / 3;
  const [hop, w, short, long] = [rate / 50, rate / 25, Math.floor(rate / 450), Math.floor(rate / 65)];
  const out = new Float32Array(Math.max(0, Math.floor((n - w - long) / hop) + 1)).fill(NaN);
  const like = new Float64Array(long + 2);
  for (let f = 0; f < out.length; f++) {
    const at = f * hop;
    let own = 0;
    for (let i = 0; i < w; i++) own += y[at + i] ** 2;
    if (own < w * 0.0009 * top * top || !own) continue; // a pause
    let other = 0;
    let best = 0;
    for (let i = 0; i < w; i++) other += y[at + short - 1 + i] ** 2;
    like.fill(0);
    for (let lag = short - 1; lag <= long + 1 && at + lag + w <= n; lag++) {
      let both = 0;
      for (let i = 0; i < w; i++) both += y[at + i] * y[at + lag + i];
      like[lag] = both / Math.sqrt(own * other + 1e-12);
      if (lag >= short && lag <= long) best = Math.max(best, like[lag]);
      if (at + lag + w < n) other += y[at + lag + w] ** 2 - y[at + lag] ** 2;
    }
    if (best < 0.6) continue;
    // the first period that fits nearly as well as the best: twice a period always fits too
    for (let lag = short; lag <= long; lag++) {
      if (like[lag] < 0.88 * best || like[lag] < like[lag - 1] || like[lag] < like[lag + 1]) continue;
      out[f] = 12 * Math.log2(rate / lag / 100);
      break;
    }
  }
  return out;
}
/**
 * Where the voice goes up and down the most for `seconds` – the voice made from it copies that –, without long pauses in it.
 * → its start in seconds, or -1 when no part has enough talking in it. The first two minutes are looked at.
 */
export function liveliest(x, seconds) {
  const p = pitchOf(x.subarray(0, 120 * RATE));
  const n = Math.round(seconds * 50);
  let best = -1;
  let most = 0;
  for (let from = 0; from < Math.max(1, p.length - n + 26); from += 25) {
    const part = p.subarray(from, from + n);
    const heard = [];
    let still = 0;
    let longest = 0;
    for (const v of part) {
      if (Number.isNaN(v)) longest = Math.max(longest, ++still);
      else {
        still = 0;
        heard.push(v);
      }
    }
    if (heard.length < 0.3 * n || longest > 60) continue; // 1.2 s of nothing
    heard.sort((a, b) => a - b);
    const at = (q) => heard[Math.round(q * (heard.length - 1))];
    // past an octave it is music, or two people
    const spread = at(0.9) - at(0.1);
    const score = (spread > 12 ? 24 - spread : spread) * Math.min(1, heard.length / (0.55 * n));
    if (score > most) {
      most = score;
      best = from / 50;
    }
  }
  return best;
}
/** The part from `start` for `seconds`, cut in the pauses nearest to both ends. → samples */
export function partOf(x, start, seconds) {
  const a = quietNear(x, Math.round(start * RATE));
  const b = quietNear(x, Math.min(x.length, Math.round((start + seconds) * RATE)));
  return x.subarray(a, Math.min(b > a ? b : x.length, a + LONGEST * RATE));
}

/** Samples ⇄ base64 of 16-bit ones, as they go to the plugin and come from it. */
export function toBase64(x) {
  const b = new Uint8Array(x.length * 2);
  const v = new DataView(b.buffer);
  for (let i = 0; i < x.length; i++) v.setInt16(i * 2, Math.round(Math.max(-1, Math.min(1, x[i])) * 32767), true);
  let s = '';
  for (let i = 0; i < b.length; i += 8192) s += String.fromCharCode(...b.subarray(i, i + 8192));
  return btoa(s);
}
/** A sound file of samples, for a player and for the page's own decoder. */
export function wavOf(pcm, rate) {
  const b = new Uint8Array(44 + pcm.length);
  const v = new DataView(b.buffer);
  const put = (at, s) => [...s].forEach((c, i) => (b[at + i] = c.charCodeAt(0)));
  put(0, 'RIFF');
  v.setUint32(4, 36 + pcm.length, true);
  put(8, 'WAVEfmt ');
  v.setUint32(16, 16, true);
  v.setUint16(20, 1, true);
  v.setUint16(22, 1, true);
  v.setUint32(24, rate, true);
  v.setUint32(28, rate * 2, true);
  v.setUint16(32, 2, true);
  v.setUint16(34, 16, true);
  put(36, 'data');
  v.setUint32(40, pcm.length, true);
  b.set(pcm, 44);
  return b;
}
export const fromBase64 = (s) => Uint8Array.from(atob(s || ''), (c) => c.charCodeAt(0));

/** What the engine noticed about the recording (NEUTTS_VOICE_WARN_*), as something to do about it. */
export function warningsOf(bits) {
  return [
    [16, 'The words do not seem to be what is said: check them, every word counts'],
    [1, 'Under 3 seconds of talking: 5 to 8 sound more like them'],
    [2, 'Over 15 seconds of talking: the first word will take longer'],
    [4, 'There may be a sound just before the first word or after the last'],
    [8, 'Some words may be badly timed'],
    [32, 'There is steady noise in it, and the voice has it too'],
    [64, 'It sounds like a phone call, and so does the voice'],
    [128, 'There is a lot of echo, and the voice has it too'],
  ].filter(([b]) => bits & b).map(([, t]) => t);
}
