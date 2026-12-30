import { describe, expect, it } from 'vitest';
import { askedFor, asksPicture, dropMarks, everyOf, holdPictures, isDue, markFits, PIC_EVERY, picGate, repliesSince, settlePictures } from '../../src/picturn.js';
import { ALT_FIELDS } from '../../src/versions.js';
import { picTags } from '../../src/rppics.js';
import { PROMPT_DEFS } from '../../src/prompts.js';

const PIC = '![a cat](imagine: a cat, sitting)';
const PHOTO = '![photo: me at the beach](imagine: Ann, beach (sunny), selfie)';
const SCENE = '![scene: the inn](imagine: an old inn, night)';
const u = (content = 'hi') => ({ role: 'user', content });
const a = (content = 'Words.', more = {}) => ({ role: 'assistant', content, ...more });
const pass = (text, o = {}, live = false) => picGate(o).pass(text, { live });

describe('the count (decision 754)', () => {
  it('knows the choices, the chat before the settings, and nothing else', () => {
    expect(everyOf('3', 'ask')).toBe('3');
    expect(everyOf(undefined, 'ask')).toBe('ask');
    expect(everyOf('abc', '5')).toBe('5');
    expect(everyOf({}, 7)).toBe('fit');
    expect(everyOf(3, undefined)).toBe('fit');
  });
  it('is due at the Nth reply, stays due until a picture came, and starts anew after it', () => {
    const chat = [a('Greeting', { greeting: true })];
    const due = [];
    for (let i = 1; i <= 9; i++) {
      chat.push(u());
      due.push(isDue('3', chat, chat.length));
      chat.push(a(i === 4 ? `Yes. ${PIC}` : 'No.'));
    }
    expect(due).toEqual([false, false, true, true, false, false, true, true, true]);
    expect(isDue('1', chat, chat.length)).toBe(true);
    expect(isDue('ask', chat, chat.length)).toBe(false);
    expect(isDue('fit', chat, chat.length)).toBe(false);
  });
  it('takes no greeting, failed, empty or written reply, no scene, no output of a command, and nobody else’s message', () => {
    const list = [a('Hello', { greeting: true }), u(), a('', { error: 'x' }), a('half', { error: 'x' }), a('  '), a('out', { shellOut: true }), a('r', { reviewOf: '' }), a('r', { recap: {} }), a('o', { overview: {}, hidden: true }), a('note', { acpAside: true }), a('…', { streaming: true }), u('/usage'), a('12 %', { acpParts: [{ t: 'text', s: '12 %' }] })];
    expect(repliesSince(list, list.length)).toBe(0);
    expect(repliesSince([a(PIC), a(`Look. ${SCENE}`), a('b')], 3)).toBe(2);
    // the app's own notes in an agent's reply are no words of it
    const note = '_(stopped before it was sent)_';
    expect(repliesSince([a(note, { acpParts: [{ t: 'text', app: true, s: note }] })], 1)).toBe(0);
    // each member of a group and each guest counts; words or a picture before a tool step too
    expect(repliesSince([a('x', { personaId: 'p1' }), a('y', { personaId: 'p2', guest: true }), a('', { rounds: [{ content: 'So.', calls: [] }] })], 3)).toBe(3);
    expect(repliesSince([a('x', { rounds: [{ content: PIC, calls: [] }] }), a('y')], 2)).toBe(1);
  });

  it('agrees with a simple count over random chats with swipes, new tries, edits and deletes', () => {
    let seed = 754;
    const rnd = (n) => (seed = (seed * 1103515245 + 12345) % 2147483648) % n;
    const texts = ['One.', `Two. ${PIC}`, `${PHOTO}\n\nThree.`, `Four. ${SCENE}`, '', 'Five.', 'Six.', 'Seven.'];
    const make = () => {
      const text = texts[rnd(texts.length)];
      return a(text, rnd(9) === 0 ? { error: 'Network', content: '' } : {});
    };
    // the slow way: what every message is, written out, then the newest picture looked for
    const slow = (chat, i, n) => {
      const kinds = chat.slice(0, i).filter((m) => m.role === 'assistant' && !m.greeting).map((m) => (/!\[(?!scene)[^\]]*\]\(imagine:/.test(m.content) ? 'P' : m.error || !m.content.trim() ? '' : 'r')).join('');
      return kinds.length - kinds.lastIndexOf('P') - 1 >= n - 1;
    };
    let looked = 0;
    for (let round = 0; round < 300; round++) {
      const chat = [a(`Hi ${rnd(2) ? PIC : ''}`, { greeting: true })];
      for (let step = 0; step < 40; step++) {
        const i = rnd(chat.length);
        const m = chat[i];
        const what = rnd(7);
        if (what <= 2) chat.push(u(), make());
        else if (what === 3 && m.role === 'assistant') {
          // another version of it, and back again
          const now = m.content;
          m.alts = [...(m.alts || []), now, texts[rnd(texts.length)]];
          m.content = m.alts[rnd(m.alts.length)];
        } else if (what === 4) chat.splice(i, 1 + rnd(2));
        else if (what === 5) chat.splice(i);
        else if (m.role === 'assistant') m.content = texts[rnd(texts.length)];
        if (!chat.length) chat.push(a('Hi', { greeting: true }));
        for (const n of ['1', '3', '5', '10']) {
          const at = rnd(chat.length + 1);
          expect(isDue(n, chat, at)).toBe(slow(chat, at, Number(n)));
          looked++;
        }
      }
    }
    expect(looked).toBe(48000);
  });
});

describe('asked for (decision 754)', () => {
  it('hears a request in many languages', () => {
    for (const t of ['Send me a photo!', 'can you send a pic', 'one more selfie?', 'Draw me your house', 'show me', 'Let me see', 'take a picture of us', 'Schick mir ein Foto', 'Zeig mir das Zimmer', 'mach ein Bild', 'envoie-moi une image', 'montre-moi', 'mándame una foto', 'muéstrame', 'enséñame tu casa', 'manda uma imagem', 'me mostra', 'mandami una foto', 'Magpadala ka ng litrato', 'patingin naman', 'pakita mo', 'larawan', 'kirim gambar', 'wyślij zdjęcie', 'pokaż mi', 'пришли фото', 'покажи', 'скинь фотку', 'надішли світлину', 'bana resim gönder', 'fotoğraf at', 'cho anh xem ảnh', '写真を送って', '見せて', '发张照片', '給我看', '사진 보내줘', 'أرسلي صورة', 'فوتي صورتك', 'फोटो भेजो', 'ส่งรูปมา', 'תשלחי תמונה', '📸?'])
      expect(asksPicture(t), t).toBe(true);
  });
  it('is quiet about ordinary lines', () => {
    for (const t of ['', 'Hello there.', 'I draw my sword and wait.', 'She draws closer.', 'I draw a breath', 'What a topic', 'I imagine so', 'Epic!', 'Build a fire', 'We go to the market', 'Ich gehe nach Hause', 'Kumusta ka?', 'おはよう']) expect(asksPicture(t), t).toBe(false);
  });
  it('looks at what the reply answers, until a picture came for it', () => {
    const chat = [u('a photo please'), a('No.'), u('fine'), a('ok')];
    expect(askedFor(chat, 1)).toBe(true);
    expect(askedFor(chat, 3)).toBe(true); // it has not come yet
    expect(askedFor([u('a photo please'), a('Not now.')], 2)).toBe(true); // ▶ with nothing typed: still waiting
    expect(askedFor([u('a photo please'), a(PHOTO)], 2)).toBe(false);
    expect(askedFor([u('a photo please'), u('and hurry')], 2)).toBe(true);
    expect(askedFor([{ ...u('Foto?'), content: 'Hm?', tr: { text: 'Foto?' } }], 1)).toBe(true); // your own words, when it is translated
    expect(askedFor([{ ...u('photo'), fromApp: true }], 1)).toBe(false);
    expect(askedFor([u('hi'), a('…', { picAsk: true })], 1)).toBe(true);
    expect(askedFor([u('hi'), a('…', { rounds: [{ content: '', calls: [], steer: 'with a picture' }] })], 1)).toBe(true);
    expect(askedFor([u('hi'), a('…', { rounds: [{ content: '', calls: [], steer: 'the picture', auto: 'check' }] })], 1)).toBe(false);
  });
});

describe('a picture before its turn goes out of the reply (decision 754)', () => {
  it('without a gap, a lone mark or a lost word', () => {
    expect(pass(`One.\n\n${PIC}\n\nTwo.`)).toBe('One.\n\nTwo.');
    expect(pass(`One.\n${PIC}\n\nTwo.`)).toBe('One.\n\nTwo.');
    expect(pass(`One. ${PIC} Two.`)).toBe('One. Two.');
    expect(pass(`One${PIC}two`)).toBe('One two');
    expect(pass(`One ${PIC}.`)).toBe('One.');
    expect(pass(`${PIC}\n\nTwo.`)).toBe('Two.');
    expect(pass(`One.\n\n*${PIC}*\n\nTwo.`)).toBe('One.\n\nTwo.');
    expect(pass(`One.\n- a\n- ${PIC}\n- b`)).toBe('One.\n- a\n- b');
    expect(pass(`*She smiles.\n${PIC}*`)).toBe('*She smiles.*');
    expect(pass(`One.\n\n${PIC}\n${PHOTO}\n\nTwo.`)).toBe('One.\n\nTwo.');
    expect(pass(`One.\n\n${PIC}`).trimEnd()).toBe('One.');
  });
  it('leaves scenes, other pictures and text alone', () => {
    for (const t of [`One.\n\n${SCENE}\n\nTwo.`, 'A ![cat](https://example.com/c.png) b', 'plain', '![x](file.png)', '']) expect(pass(t)).toBe(t);
    expect(pass(`${SCENE}\n\n${PIC}\n\nTwo.`)).toBe(`${SCENE}\n\nTwo.`);
  });
  it('due: the first one stays; asked: all; marked: that one, without the mark', () => {
    expect(pass(`${PIC}\n\n${PHOTO}\n\nTwo.`, { due: true })).toBe(`${PIC}\n\nTwo.`);
    expect(pass(`${PIC}\n\n${PHOTO}`, { asked: true })).toBe(`${PIC}\n\n${PHOTO}`);
    for (const [cap, left] of [['asked: a cat', 'a cat'], ['Asked: photo: me', 'photo: me'], ['photo: asked: me', 'photo: me'], ['asked photo: me', 'photo: me'], ['asked for: a cat', 'a cat']]) expect(pass(`A ![${cap}](imagine: x (y), z) b ${PIC}`)).toBe(`A ![${left}](imagine: x (y), z) b `);
    expect(pass('![asked to dance](imagine: x)\n\nB')).toBe('B');
  });
  it('a half written one never shows while it is written, and a cut one goes', () => {
    const whole = `He looks.\n\n${PIC}\n\nShe laughs.`;
    let before = '';
    for (let n = 0; n <= whole.length; n++) {
      const t = pass(whole.slice(0, n), {}, true);
      expect(t).not.toMatch(/!\[|imagine|cat/);
      expect(t.startsWith(before.trimEnd())).toBe(true); // it only grows
      before = t;
    }
    expect(before).toBe('He looks.\n\nShe laughs.');
    expect(pass('One.\n\n![a cat](imagine: a cat, sit').trim()).toBe('One.');
    expect(pass('One.\n\n![a cat](imagine: a cat, sit', { due: true })).toContain('imagine');
    expect(pass('One.\n\n![scene: the inn](imagine: an ol')).toContain('imagine');
    expect(pass('One. ![asked: a cat](imagine: a c')).toContain('imagine');
    expect(pass('One. ![logo](https://exa')).toBe('One. ![logo](https://exa');
  });

  const no = { due: false, asked: false };
  it('a reply that was nothing else keeps the picture’s words', () => {
    const m = a(PIC);
    holdPictures(m, no);
    expect(m.content).toBe('*a cat*');
    const c = a(`${PIC}\n<choices>\nGo\nStay\n</choices>`);
    holdPictures(c, no);
    expect(c.content).toBe('*a cat*\n<choices>\nGo\nStay\n</choices>');
    const p = a('', { acpParts: [{ t: 'text', app: true, s: '_(note)_\n\n' }, { t: 'text', s: PHOTO }] });
    holdPictures(p, no);
    expect(p.acpParts.map((x) => x.s)).toEqual(['_(note)_\n\n', '*me at the beach*']);
    const n = a('![](imagine: a cat)');
    holdPictures(n, no);
    expect(n.content).toBe('*a cat*');
  });
  it('works through tool steps and an agent’s parts, and twice is the same as once', () => {
    const m = a(`End. ${PIC}`, { rounds: [{ content: PHOTO, calls: [] }] });
    holdPictures(m, { due: true, asked: false });
    expect(m.rounds[0].content).toBe(PHOTO);
    expect(m.content.trim()).toBe('End.');
    const p = a(`x`, { acpParts: [{ t: 'text', s: `A. ${PIC}\n\n` }, { t: 'tool' }, { t: 'text', s: `B. ![asked: me](imagine: me)\n\nC.` }] });
    holdPictures(p, no);
    const once = JSON.stringify(p);
    expect(p.acpParts[2].s).toBe('B. ![me](imagine: me)\n\nC.');
    expect(p.acpParts[0].s).not.toContain('![');
    holdPictures(p, no);
    expect(JSON.stringify(p)).toBe(once);
  });
  it('Continue: what is in the reply stays, a new one only if there was none', () => {
    const m = a(`You wrote this. ${PIC}`);
    settlePictures(m);
    m.content += ` More. ${PHOTO}`;
    holdPictures(m, no);
    expect(m.content).toBe(`You wrote this. ${PIC} More. `);
    const cut = a('A ![a cat](imagine: a c');
    settlePictures(cut);
    cut.content += 'at)\n\nB';
    holdPictures(cut, { due: true, asked: false });
    expect(picTags(cut.content)).toHaveLength(1);
  });
  it('a reply without a picture is not touched', () => {
    const m = a('Words.  \n', { rounds: [{ content: 'x ', calls: [] }] });
    const was = JSON.stringify(m);
    for (const due of [true, false]) holdPictures(m, { due, asked: false });
    expect(JSON.stringify(m)).toBe(was);
  });
});

describe('what the model is told (decision 754)', () => {
  it('two short lines, and the half sentence that goes for “every reply” is in the default prompt', () => {
    const d = (k) => PROMPT_DEFS.find((x) => x.key === k).default;
    expect(d('rp_pictures')).toContain('At most one picture per reply, and not in every reply.');
    expect(d('rp_pic_due').length).toBeLessThan(80);
    expect(d('rp_pic_wait').length).toBeLessThan(160);
    expect(d('rp_pic_wait')).toContain('"asked:"');
    expect(PIC_EVERY[0]).toBe('fit');
  });
});

describe('what the review found (decision 754)', () => {
  it('a picture you made yourself and added to the chat is no reply of the story', () => {
    expect(repliesSince([a('x'), u(), a('🎨 *a cat*', { imagined: { prompt: 'a cat' }, shownImages: [] }), u()], 4)).toBe(1);
  });
  it('hears more ways to ask', () => {
    for (const t of ['send nudes', 'Show the harbour!', 'Hm. *smiles* Show it to me', 'What do you look like?', 'Paint the harbour', 'Snap the sunset for me', 'selfy?', 'got a polaroid?', 'visualize this', 'Mal mir einen Drachen', 'mach mal ein Bildchen', 'stuur een plaatje', 'schets het', 'rita mig', 'tegn mig', 'namaluj mnie', 'pokaz mi', 'fais voir', 'peins-moi', 'fammi vedere', 'fatti un autoscatto', 'dibújame', 'píntame', 'mándame una fotito', 'retrátame', 'deixa eu ver', 'trimite o poză', 'desenează', 'изобрази это', 'скинь пикчу', 'عکس بفرست', 'تصویر', 'ছবি দাও', 'படம்', 'tasveer bhejo', '写メちょうだい', '描け', '发张图', '看看你', 'cho em xem', 'papicture', 'lähetä kuvia', 'στείλε φωτό', 'ζωγραφισε'])
      expect(asksPicture(t), t).toBe(true);
    // at the end of a long message too
    expect(asksPicture('She walks along the pier. '.repeat(400) + 'Send me a photo.')).toBe(true);
    expect(asksPicture('Send me a photo. ' + 'She walks along the pier. '.repeat(400))).toBe(true);
  });
  it('words that only look like one', () => {
    for (const t of ['I draw a deep breath', 'I draw her closer to me', 'The storm is drawing near', 'photosynthesis and photons', '映画を見に行こう', '計画を立てよう', '漫画を読む', '彼女は笑顔を見せた', '我们的计划', '看动画片', '그림자가 길다', 'สภาพอากาศดี', 'คุณภาพดี', 'hình như trời mưa', 'Ben resmen yoruldum', 'obraziła się', 'gambaran umum', 'фотон', 'малюсенький', 'She has a male voice', 'I was showing him the way'])
      expect(asksPicture(t), t).toBe(false);
  });
  it('a photo that was promised may come a little later, and once', () => {
    const chat = [u('Send me a selfie'), a('Give me a minute…'), u('Okay :)')];
    expect(askedFor(chat, 3)).toBe(true);
    expect(askedFor([...chat, a(PHOTO), u('Nice!')], 5)).toBe(false);
    expect(askedFor([...chat, a('Hm.'), u('And?'), a('Soon.'), u('Tell me of the sea'), a('It is wide.'), u('I see')], 9)).toBe(false); // not for ever
    expect(askedFor([u('Send me a selfie'), a(PHOTO), u('One more!')], 3)).toBe(true); // “more” right after one
    expect(askedFor([u('hi'), a('Tea?'), u('One more!')], 3)).toBe(false);
  });
  it('in a group each one you asked may send theirs, but not again and again', () => {
    const ann = (t) => a(t, { personaId: 'ann' });
    const ben = (t) => a(t, { personaId: 'ben' });
    expect(askedFor([u('A selfie of each of you!'), ann(PHOTO), ben('…')], 2)).toBe(true);
    expect(askedFor([u('A selfie of each of you!'), ann(PHOTO), ben(PHOTO), ann('…')], 3)).toBe(false);
    expect(askedFor([u('A selfie of each of you!'), ann(PHOTO), ben('No.'), ann('Ha.'), ben('…')], 4)).toBe(false);
    expect(askedFor([u('Ann, a selfie!'), ann(PHOTO), u('Nice'), ben('…')], 3)).toBe(false);
  });
  it('the model’s mark counts only where you can have asked', () => {
    const marked = '![asked: photo: me](imagine: Ann, selfie)';
    const no = { due: false, asked: false, mark: false };
    expect(pass(`A.\n\n${marked}\n\nB.`, no)).toBe('A.\n\nB.');
    expect(pass(`A.\n\n${marked}`, { due: true, mark: false })).toBe('A.\n\n![photo: me](imagine: Ann, selfie)');
    expect(markFits([u('gimme'), a('…')], 1)).toBe(true);
    expect(markFits([u('gimme'), a(PHOTO), a('…')], 2)).toBe(false); // ▶ and Auto: your last words were answered
    expect(markFits([u('gimme'), a('Later.'), a('…')], 2)).toBe(true);
    expect(markFits([u('gimme'), a(PHOTO), a('…', { picAsk: false })], 2)).toBe(true); // /guide in words the app does not know
    expect(markFits([a('Hi', { greeting: true }), a('…')], 1)).toBe(false);
  });
  it('the mark goes from a caption also when the setting is changed while the reply is written', () => {
    const m = a('Here. ![asked: photo: me](imagine: Ann) and ![a cat](imagine: a cat)', { rounds: [{ content: '![asked: a cat](imagine: a cat)', calls: [] }], acpParts: [{ t: 'text', s: '![asked: a cat](imagine: a cat)' }] });
    dropMarks(m);
    expect([m.content, m.rounds[0].content, m.acpParts[0].s]).toEqual(['Here. ![photo: me](imagine: Ann) and ![a cat](imagine: a cat)', '![a cat](imagine: a cat)', '![a cat](imagine: a cat)']);
    expect(m.picOk).toBe(undefined);
  });
  it('no pair of marks, bracket or fence is left empty, and what follows keeps its place', () => {
    expect(pass(`She waves **${PIC}** and sits.`)).toBe('She waves and sits.');
    expect(pass(`She waves (${PIC}) and sits.`)).toBe('She waves and sits.');
    expect(pass(`She waves \`${PIC}\`.`)).toBe('She waves.');
    expect(pass(`*nods*${PIC}*waves*`)).toBe('*nods* *waves*');
    expect(pass(`*She smiles. ${PIC}* "Hi."`)).toBe('*She smiles.* "Hi."');
    expect(pass(`*${PIC} She smiles.*`)).toBe('*She smiles.*');
    expect(pass(`"Look! ${PIC}" he says.`)).toBe('"Look!" he says.');
    expect(pass(`One.${PIC}"Two."`)).toBe('One. "Two."');
    expect(pass(`A.\n\n\`\`\`\n${PIC}\n\`\`\`\n\nB.`)).toBe('A.\n\nB.');
    expect(pass(`\`\`\`\nx\n\`\`\`\n${PIC}\n\`\`\`\ny\n\`\`\``)).toBe('```\nx\n```\n```\ny\n```');
    expect(pass(`- one\n  ${PIC}\n  - under it`)).toBe('- one\n  - under it');
    expect(pass(`> Hi.\n> ${PIC}\n> Bye.`)).toBe('> Hi.\n> Bye.');
  });
  it('a tag cut off in its caption goes too', () => {
    expect(pass('One.\n\n![photo: me at').trim()).toBe('One.');
    expect(pass('One.\n\n![photo: me](').trim()).toBe('One.');
    expect(pass('One. ![a cat]')).toBe('One. ![a cat]');
  });
  it('a version of a reply keeps what was asked for it and what is settled in it', () => {
    expect(ALT_FIELDS).toEqual(expect.arrayContaining(['picAsk', 'picOk']));
  });
});
