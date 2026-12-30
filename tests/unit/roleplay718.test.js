// Decision 718 (area 07 gone through again): roleplay. Each of these failed before it.
import { Worker } from 'node:worker_threads';
import { describe, expect, it, vi } from 'vitest';
import { activeLore, importLorebook, newEntry } from '../../src/lore.js';
import { applyLivingChanges, hideLivingChanges, parseLivingChanges } from '../../src/livinglore.js';
import { parseLoreSuggestions } from '../../src/lorehelp.js';
import { mentionMatcher } from '../../src/storypeople.js';
import { loreWords } from '../../src/rppics.js';
import { cardLorebook, fillMacros, readCard, writePngText } from '../../src/cards.js';
import { cleanTracker, trackerToVars } from '../../src/tracker.js';
import { expandMacros } from '../../src/rp.js';
import { groupBlock } from '../../src/group.js';
import { nameHits } from '../../src/chatindex.js';
import { applyReimport } from '../../src/reimport.js';
import { runsAway } from '../../src/saferegex.js';
import { cutMarks } from '../../src/versions.js';

const fires = (key, text, more = {}) => activeLore([{ entries: [{ ...newEntry(), id: 'a', keys: [key], content: 'fact', ...more }] }], text).hits.length > 0;

describe('lorebook keys in every language', () => {
  it('a Japanese or Chinese key is found inside a sentence', () => {
    expect(fires('東京', '私は昨日東京に行きました')).toBe(true);
    expect(fires('アキラ', 'そこでアキラは笑った')).toBe(true);
    expect(fires('长城', '我们去看长城吧')).toBe(true);
    expect(fires('ป่า', 'เราเข้าไปในป่าด้วยกัน')).toBe(true);
    expect(fires('アン', 'アンナが来た')).toBe(false); // another name
  });
  it('a Korean key is found with its particle', () => {
    expect(fires('왕국', '왕국은 멀다')).toBe(true);
    expect(fires('민수', '그때 민수에게는 비밀이 있었다')).toBe(true);
    expect(fires('왕', '왕국은 멀다')).toBe(false);
    expect(fires('왕', '여왕이 왔다')).toBe(false);
  });
  it('a name in Latin letters is found next to them', () => {
    expect(fires('Alex', 'そこでAlexは笑った')).toBe(true);
    expect(fires('Alex', '그때 Alex는 웃었다')).toBe(true);
    expect(fires('Élodie', 'そこでÉlodieは笑った')).toBe(true);
    expect(fires('Alex', 'Alexander came')).toBe(false);
  });
  it('a Hindi key is not found in a longer word', () => {
    expect(fires('राज', 'राज यहाँ है')).toBe(true);
    expect(fires('राज', 'राजा यहाँ है')).toBe(false);
    expect(fires('محمد', 'قال محمدٌ نعم')).toBe(true); // a vowel mark is not a letter of another word
  });
  it('the same for names in a reply and the picture words', () => {
    const m = mentionMatcher([{ key: 'a', names: ['アキラ'] }, { key: 'b', names: ['민수'] }, { key: 'c', names: ['राज'] }]);
    expect(m.find('そこでアキラは笑った').map((x) => x.key)).toEqual(['a']);
    expect(m.find('민수가 웃었다').map((x) => x.key)).toEqual(['b']);
    expect(m.find('राजा आया')).toEqual([]);
    expect(loreWords([{ keys: ['黒い塔'], pic: 'black tower' }], '遠くに黒い塔が見える')).toEqual(['black tower']);
    expect(loreWords([{ keys: ['tower'], pic: 'black tower' }], 'black_tower, night')).toEqual(['black tower']); // as before: _ parts the words of a tag
  });
  it('older moments are recalled by such a name', () => {
    const messages = ['민수가 작은 배를 타고 떠났다. 바다는 아주 조용했다.', '하루 종일 비가 내렸다. 아무 일도 일어나지 않았다.', '밤새 거센 바람이 불었다. 모두 일찍 잠이 들었다.', '마침내 새벽이 왔다. 우리는 다시 먼 길을 떠났다.'].map((content) => ({ role: 'assistant', content }));
    expect(nameHits(messages, { before: 4, names: ['민수'], query: '민수는 어디에 있지?' }).map((h) => h.i)).toEqual([0]);
  });
  it('{{char}} and {{user}} in a key are the names', () => {
    const book = { entries: [{ ...newEntry(), id: 'a', keys: ['{{user}}'], content: 'fact' }] };
    const names = (t) => expandMacros(t, { char: 'Mira', user: 'Alex' });
    expect(activeLore([book], 'Alex opens the door', { names }).hits).toHaveLength(1);
    expect(activeLore([book], 'Nobody opens the door', { names }).hits).toHaveLength(0);
  });
});

describe('living lorebook and suggestions', () => {
  it('two Hindi names that differ in a vowel sign are two people', () => {
    const own = [{ ...newEntry(), id: 'a', name: 'मीना', keys: ['मीना'], content: 'मीना गाँव की वैद्य है।' }];
    const text = JSON.stringify({ changes: [{ op: 'add', name: 'मोना', keys: ['मोना'], content: 'मोना नाव चलाती है।' }] });
    const c = parseLivingChanges(text, { own });
    expect(c).toMatchObject([{ op: 'add', name: 'मोना' }]);
    const book = { entries: own };
    applyLivingChanges(book, c);
    expect(book.entries.map((e) => e.name)).toEqual(['मीना', 'मोना']);
    expect(book.entries[0].content).toContain('वैद्य');
    const one = [{ ...newEntry(), id: 'a', name: 'मीना', keys: ['मीना'] }];
    const s = JSON.stringify({ entries: [{ name: 'मोना', keys: ['मोना'], content: 'मोना नाव चलाती है।' }] });
    expect(parseLoreSuggestions(s, one)).toHaveLength(1);
  });
  it('a name that is only signs or emoji is a name', () => {
    const own = [{ ...newEntry(), id: 'a', name: '🐉', keys: ['🐉'], content: 'A red dragon.' }];
    const text = JSON.stringify({ changes: [{ op: 'add', name: '🦊', keys: ['🦊'], content: 'A fox who sells maps.' }] });
    expect(parseLivingChanges(text, { own })).toMatchObject([{ op: 'add', name: '🦊' }]);
  });
  it('your own change of one vowel sign stays when the reply is retried', () => {
    const book = { entries: [{ ...newEntry(), id: 'a', name: 'नाव', keys: ['नाव'], content: 'पुरानी' }] };
    const done = applyLivingChanges(book, [{ op: 'update', name: 'नाव', keys: ['नाव'], content: 'नाव काली है' }]);
    book.entries[0].content = 'नाव कोली है';
    hideLivingChanges(book, done);
    expect(book.entries[0].content).toBe('नाव कोली है');
  });
  it('after a cut the lorebook reads on from there', () => {
    const conv = { livingUpto: 20 };
    cutMarks(conv, 6);
    expect(conv.livingUpto).toBe(6);
  });
});

describe('cards', () => {
  const card = (data) => new File([JSON.stringify({ spec: 'chara_card_v2', data: { name: 'Mira', description: 'A ranger.', ...data } })], 'mira.json');
  it('one odd entry does not cost the whole lorebook of the card', async () => {
    const { card: c } = await readCard(card({ character_book: { name: 5, entries: [null, 'x', { keys: ['forest'], content: 'The forest is old.' }, { keys: ['mill'], content: ['The mill', 'has burnt.'], comment: 7 }, { keys: [null, 3], content: 12 }] } }));
    const b = cardLorebook(c, 'lb');
    expect(b.entries.map((e) => e.content)).toEqual(['The forest is old.', 'The mill\nhas burnt.', '12']);
    expect(b.entries[1].name).toBe('7');
    expect(b.entries[2].keys).toEqual(['3']);
    expect(b.name).toBe('5');
  });
  it('a lorebook file of card format V3', () => {
    expect(importLorebook({ spec: 'lorebook_v3', data: { name: 'World', entries: [{ keys: ['sea'], content: 'Salt.' }] } }, 'f', 'x')).toMatchObject({ name: 'World', entries: [{ content: 'Salt.' }] });
  });
  it('the card written into a PNG replaces one that is there as iTXt', async () => {
    const enc = (s) => new TextEncoder().encode(s);
    const old = enc('ccv3\0\0\0\0\0' + btoa(JSON.stringify({ spec: 'chara_card_v3', data: { name: 'Old', description: 'Old text.' } })));
    const itxt = new Uint8Array(12 + old.length);
    new DataView(itxt.buffer).setUint32(0, old.length);
    itxt.set(enc('iTXt'), 4);
    itxt.set(old, 8);
    const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, ...itxt, 0, 0, 0, 0, 0x49, 0x45, 0x4e, 0x44, 0xae, 0x42, 0x60, 0x82]);
    expect((await readCard(new File([png], 'a.png'))).card.name).toBe('Old');
    const out = writePngText(png, { chara: btoa(JSON.stringify({ spec: 'chara_card_v2', data: { name: 'New', description: 'New text.' } })), ccv3: null });
    expect((await readCard(new File([out], 'a.png'))).card.name).toBe('New');
  });
});

describe('macros', () => {
  it('a name with a dollar sign stays as it is', () => {
    expect(fillMacros('{{char}} meets {{user}}', 'Ca$$h', "Al$'ex")).toBe("Ca$$h meets Al$'ex");
  });
  it('{{description}} and the like have their own {{char}} and {{user}} filled in', () => {
    const ctx = { char: 'Mira', user: 'Alex', description: '{{char}} is a ranger who knows {{user}}.', persona: '{{user}} is a sailor.', scenario: '<BOT> waits.' };
    expect(expandMacros('{{description}} {{persona}} {{scenario}}', ctx)).toBe('Mira is a ranger who knows Alex. Alex is a sailor. Mira waits.');
    expect(expandMacros('{{description}}', { char: 'Mira', description: 'x {{description}}' })).toMatch(/^x /); // one that names itself ends
  });
  it('the line under a character’s name has their name in it', async () => {
    const p = { id: 'p1', cardMode: true, name: 'Mira', card: {} };
    await applyReimport(p, { name: 'Mira', description: '{{char}} is\na ranger.' }, null, { lorebookById: () => null, newLorebook: () => ({}), cardPrompt: () => '', picture: null, putArt: async () => {} });
    expect(p.description).toBe('Mira is a ranger.');
  });
  it('in a group each one is described by their own name', () => {
    const a = { id: 'a', name: 'Mira', description: '{{char}} is a ranger.' };
    const b = { id: 'b', name: 'Tomas', description: '{{char}} is a miller.' };
    expect(expandMacros(groupBlock(a, [a, b], ''), { char: 'Mira', user: 'Alex' })).toContain('Tomas is a miller.');
  });
});

describe('scene sheet', () => {
  it('a sheet written with the colon of Chinese and Japanese is a sheet', () => {
    expect(cleanTracker('时间：夜晚\n地点：旧磨坊', ['时间', '地点'])).toBe('时间: 夜晚\n地点: 旧磨坊');
    expect(trackerToVars('时间: 夜晚', {})).toEqual({ 时间: '夜晚' });
    expect(cleanTracker('Time: 12：30', ['Time'])).toBe('Time: 12：30');
  });
});

describe('patterns that run away', () => {
  it('also where a key is looked for in the words of a picture', () => {
    const t = performance.now();
    expect(loreWords([{ keys: ['/(a+)+$/'], pic: 'tower' }], 'a'.repeat(26) + '!')).toEqual([]);
    expect(performance.now() - t).toBeLessThan(1500);
  });
  it('also those made of signs or other letters', () => {
    for (const p of ['(-+)+$', '(=+)+x', '(~*)*#', '(é+)+$', '(가+)+$', '(\\|+)+$']) expect([p, runsAway(p)]).toEqual([p, true]);
    expect(runsAway('(?:\\w+ )+')).toBe(false);
    expect(runsAway('(?:- .+\\n)+')).toBe(false);
  });
});

// After the review of 718
describe('names glued to other letters', () => {
  // in a thread of its own: a search that never ends would hold up the whole run instead of failing
  it('every search ends, with emoji, fancy letters, Chinese and Hindi against letters and digits', async () => {
    const at = (f) => JSON.stringify(new URL(`../../src/${f}.js`, import.meta.url).href);
    const code = `(async () => {
      const [{ activeLore, newEntry }, { mentionMatcher }, { loreWords }, { nameHits }] = await Promise.all([import(${at('lore')}), import(${at('storypeople')}), import(${at('rppics')}), import(${at('chatindex')})]);
      let seed = 7;
      const rnd = (n) => (seed = (seed * 1103515245 + 12345) % 2147483648) % n;
      const parts = ['🐉', '🦊', '👩‍🚀', '❤️', '𝓐', '𝓵𝓮𝔁', '𠮷', '漢', '黒い塔', 'मीना', 'ि', '민수', '는', 'Alex', 'é', 'a', '7', '_', ' ', '-'];
      const some = (n) => Array.from({ length: 1 + rnd(n) }, () => parts[rnd(parts.length)]).join('');
      for (let i = 0; i < 1500; i++) {
        const names = [some(3), some(3), '🐉', '𝓐𝓵'];
        const text = i ? some(12) : 'the dragon🐉 came, x𝓐𝓵7';
        activeLore([{ entries: names.map((k, n) => ({ ...newEntry(), id: 'e' + n, keys: [k], content: 'x' })) }], text);
        mentionMatcher(names.map((n) => ({ key: n, names: [n] }))).find(text);
        loreWords(names.map((k) => ({ keys: [k], pic: 'x' })), text);
        nameHits([{ role: 'user', content: text + ' and so the long road went on and on' }, { role: 'user', content: 'x' }], { before: 1, names, query: text });
      }
      require('node:worker_threads').parentPort.postMessage('done');
    })()`;
    const w = new Worker(code, { eval: true });
    const said = await new Promise((resolve) => {
      const t = setTimeout(() => resolve('still searching'), 15000);
      w.on('message', (m) => (clearTimeout(t), resolve(m)));
      w.on('error', (e) => (clearTimeout(t), resolve(String(e))));
    });
    await w.terminate();
    expect(said).toBe('done');
  }, 30000);
  it('a name is made into a pattern once, not for every message', () => {
    const made = vi.fn();
    const Real = RegExp;
    vi.stubGlobal('RegExp', class extends Real {
      constructor(...a) {
        super(...a);
        if (a[0] === 'Greywater') made();
      }
    });
    try {
      const messages = Array.from({ length: 50 }, (_, i) => ({ role: 'user', content: `${i ? 'The road' : 'Greywater'} lies in the rain, day ${i} of the way` }));
      expect(nameHits(messages, { before: 50, names: ['Greywater'], query: 'Greywater again' })).toHaveLength(1);
    } finally {
      vi.unstubAllGlobals();
    }
    expect(made).toHaveBeenCalledTimes(1);
  });
});

describe('fields inside fields', () => {
  it('one level is filled in; a field in a field stays as it is', () => {
    const description = '{{description}}'.repeat(60) + ' {{char}}';
    expect(expandMacros('{{description}}', { char: 'Mira', description })).toBe('{{description}}'.repeat(60) + ' Mira');
  });
  it('a counter in a field counts once: where the field itself stands', () => {
    const ctx = { char: 'Mira', scenario: 'Day {{incvar::day}}{{getvar::day}}', vars: {} };
    const own = expandMacros(ctx.scenario, ctx);
    expect(expandMacros('Now: {{scenario}}', ctx)).toBe('Now: Day 1');
    expect(own).toBe('Day 1');
    expect(ctx.vars.day).toBe(1);
  });
});
