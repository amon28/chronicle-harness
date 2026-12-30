import fs from 'node:fs';
import { test, expect } from './helpers.js';

// Conversation mode with a paid voice: what comes next is made while the present sound plays (the speed switch
// voice-next-ready), and a narrator begins before the paragraph is finished (narrator-starts-early).
// ElevenLabs is a stand-in inside the page: a request takes `ms(letters)`, a sound lasts letters / pace seconds.
// BENCH=<file> also measures at real speeds: research/bench/speech-flow/README.md.
const VOICE = '21m00Tcm4TlvDq8ikWAM';
const OTHER = 'pNInz6obpgDQGcFmaJgB';
const S = [
  'The lighthouse stood at the end of the road and nobody had been there for years.',
  'You could still hear the sea from the kitchen window, even when it was shut.',
  'I think we should begin with the letters, because they are the oldest thing in the house.',
  'After that we can look at the photographs and put names on the back of each one.',
];
const PLAIN = [...S, ...S].join(' ');
const STORY = `${S.slice(0, 3).join(' ')} "Come in, the door is open," she says, "the kettle is on." ${S[3]}\n\n"You are late, and you know it," she adds. ${S[1]}`;
const MORE = `Nobody answered him for a long while. The lamp went out. "Then I will go alone, as I always do," he says. The stairs were wet, and he took them slowly.\n\n"Wait for me, please!" she calls. The door fell shut behind them both.`;

// reply: its text, or a list: each entry but the last is a step that ends with a tool call
const rig = ({ reply, cps, pace, base, per, said, switches, slowEnd = 0 }) => {
  if (globalThis !== globalThis.top) return; // a frame of the app's own: no storage there
  for (const [k, v] of Object.entries(switches)) localStorage.setItem('speed:' + k, v);
  const ls = {};
  const log = (globalThis.__log = []);
  const put = (what, o = {}) => (log.push({ what, at: Math.round(performance.now()), ...o }), log.at(-1));
  const emit = (n, e) => (ls[n] || []).forEach((f) => f(e));
  let turns = 0;
  globalThis.__ocmSpeech = {
    addListener: (n, f) => ((ls[n] ||= []).push(f), Promise.resolve({ remove: () => (ls[n] = ls[n].filter((x) => x !== f)) })),
    speak: async ({ text, id, voice }) => {
      put('sound', { n: text.length, text, voice: voice || 'phone' });
      setTimeout(() => (put('soundEnd'), emit('speechDone', { id, how: 'done' })), (text.length / pace) * 1000);
    },
    stop: async () => {},
    micPermission: async () => ({ granted: true }),
    startLive: async () => {
      put('listen');
      if (!turns++) setTimeout(() => emit('liveResult', { text: said }), 100);
    },
    silence: () => emit('liveEnd', { error: 'silence' }),
    finishLive: async () => {},
    stopLive: async () => {},
    listen: async () => ({ text: '' }),
    voices: async () => ({ voices: [], engines: [] }),
    keepScreen: async ({ on }) => void put('screen', { on }),
  };
  // a sound is its letters: the bytes of the answer are the words themselves
  const words = new Map();
  const real = URL.createObjectURL.bind(URL);
  URL.createObjectURL = (b) => {
    const u = real(b);
    if (b.type === 'audio/mpeg') words.set(u, b);
    return u;
  };
  globalThis.Audio = class {
    constructor(u) {
      this.src = u;
    }
    play() {
      const b = words.get(this.src);
      globalThis.__audio = this;
      const sound = put('sound', { n: b.size });
      b.text().then((t) => (sound.text = t));
      this.t = setTimeout(() => {
        this.ended = true;
        put('soundEnd');
        this.onended?.();
      }, (b.size / pace) * 1000);
      return Promise.resolve();
    }
    /** Android gives the sound back: the rest of it plays. */
    goOn() {
      this.onplaying?.();
      this.t = setTimeout(() => {
        this.ended = true;
        put('soundEnd');
        this.onended?.();
      }, 300);
    }
    pause() {
      if (this.ended) return;
      clearTimeout(this.t);
      this.onpause?.();
    }
  };
  const fetched = globalThis.fetch.bind(globalThis);
  let open = 0;
  let steps = 0;
  globalThis.fetch = async (u, o) => {
    const url = String(u?.url || u);
    if (url.includes('api.elevenlabs.io')) {
      if (!url.includes('/text-to-speech/')) throw new Error('not asked for in this test');
      const { text } = JSON.parse(o.body);
      put('ask', { n: text.length, text, open: ++open, voice: /speech\/(\w+)/.exec(url)[1] });
      if (globalThis.__refuse) return open--, new Response('{}', { status: 429 });
      await new Promise((r) => setTimeout(r, base + per * text.length));
      open--;
      return new Response(new TextEncoder().encode(text), { headers: { 'content-type': 'audio/mpeg' } });
    }
    if (url.includes('chat/completions') && String(o?.body).includes(said) && JSON.parse(o.body).stream) {
      const enc = new TextEncoder();
      const send = (c, x) => c.enqueue(enc.encode(`data: ${JSON.stringify({ choices: [x] })}\n\n`));
      const step = [reply].flat()[steps];
      const more = ++steps < [reply].flat().length;
      put('request');
      const body = new ReadableStream({
        async start(c) {
          o.signal?.addEventListener('abort', () => c.error(new DOMException('stopped', 'AbortError')));
          await new Promise((r) => setTimeout(r, 300));
          const t0 = performance.now();
          for (let i = 0; i < step.length && !o.signal?.aborted; ) {
            const to = Math.min(step.length, Math.ceil(((performance.now() - t0) / 1000) * cps) + 4);
            if (to > i) send(c, { delta: { content: step.slice(i, to) } });
            i = to;
            await new Promise((r) => setTimeout(r, 40));
          }
          if (o.signal?.aborted) return;
          await new Promise((r) => setTimeout(r, slowEnd));
          put('written');
          if (more) send(c, { delta: { tool_calls: [{ index: 0, id: 'call_' + steps, type: 'function', function: { name: 'list_files', arguments: '{}' } }] } });
          send(c, { delta: {}, finish_reason: more ? 'tool_calls' : 'stop' });
          c.enqueue(enc.encode('data: [DONE]\n\n'));
          c.close();
        },
      });
      return new Response(body, { headers: { 'content-type': 'text/event-stream' } });
    }
    return fetched(u, o);
  };
};
const SAID = 'go on then please';
const QUICK = { cps: 400, pace: 150, base: 200, per: 0 }; // fast enough for a test, in the proportions of the real thing
/** conv: what the roleplay's chat has besides its two messages; null: a plain new chat. */
const begin = async (app, o, conv = {}) => {
  await app.addInitScript(rig, { ...QUICK, said: SAID, switches: {}, ...o });
  const t = Date.now();
  await app.evaluate(
    async (c) => {
      await new Promise((res) => {
        const r = indexedDB.open('chronicle');
        r.onsuccess = () => {
          const tx = r.result.transaction('conversations', 'readwrite');
          tx.objectStore('conversations').put(c);
          tx.oncomplete = res;
        };
      });
    },
    { id: 'vrp', title: 'Voice RP', createdAt: t, updatedAt: t, personaId: 'roleplay', messages: [{ role: 'user', content: 'hello', at: t }, { role: 'assistant', content: 'She waves. "Hello there," she says.', at: t }], ...conv },
  );
  await app.reload();
  await app.waitForSelector('body[data-ready="1"]');
  if (conv) {
    await app.click('#menu-btn');
    await app.click('.mode-tab[data-mode="rp"]');
    await app.click('.conv-title:has-text("Voice RP")');
  }
  await app.fill('#input', '/voice');
  await app.click('#send-btn');
};
const logOf = (app) => app.evaluate(() => globalThis.__log);
const heard = async (app, timeout = 30000) => {
  await expect.poll(async () => (await logOf(app)).filter((x) => x.what === 'listen').length, { timeout }).toBe(2);
  return logOf(app);
};
const squash = (t) => t.replace(/["\s]+/g, '');
const only = (l, what) => l.filter((x) => x.what === what);
/** The silences between two sounds of one answer, in ms. */
const gaps = (l) => l.filter((x) => /^sound/.test(x.what)).flatMap((x, i, a) => (x.what === 'sound' && i ? [x.at - a[i - 1].at] : []));
const OLD = { 'voice-next-ready': '0', 'narrator-starts-early': '0' };
const eleven = { ttsDialogue: false, ttsEngine: 'elevenlabs', ttsVoice: VOICE };

test.describe('one ElevenLabs voice', () => {
  test.use({ appSettings: { elevenKey: 'k', prefs: eleven } });
  test('the next words are asked for while the present ones are heard, once each', async ({ app }) => {
    await begin(app, { reply: PLAIN });
    const l = await heard(app);
    const asks = only(l, 'ask');
    expect(asks.length).toBeGreaterThan(1);
    expect(squash(asks.map((x) => x.text).join(''))).toBe(squash(PLAIN)); // nothing twice, nothing left out
    for (const x of asks.slice(1)) expect(l.slice(0, l.indexOf(x)).findLast((y) => /^sound/.test(y.what)).what).toBe('sound'); // one plays
    expect(Math.max(...gaps(l))).toBeLessThan(200); // shorter than a request
  });
  test('switched off, they are asked for when it has gone silent, as before', async ({ app }) => {
    await begin(app, { reply: PLAIN, switches: OLD });
    const l = await heard(app);
    const asks = only(l, 'ask');
    expect(squash(asks.map((x) => x.text).join(''))).toBe(squash(PLAIN));
    for (const x of asks.slice(1)) expect(l.slice(0, l.indexOf(x)).findLast((y) => /^sound/.test(y.what)).what).toBe('soundEnd');
    expect(Math.min(...gaps(l))).toBeGreaterThanOrEqual(200);
  });
  test('interrupted: what was made ahead is not said, and it listens', async ({ app }) => {
    await begin(app, { reply: PLAIN, pace: 40 });
    await expect.poll(async () => only(await logOf(app), 'ask').length, { timeout: 15000, intervals: [30] }).toBe(2);
    await app.click('#vm-orb');
    await app.waitForTimeout(1200);
    const l = await logOf(app);
    expect(only(l, 'sound').length).toBe(1);
    expect(only(l, 'ask').length).toBe(2); // one piece at most was made for nothing
    expect(only(l, 'listen').length).toBe(2);
    await expect(app.locator('#voice-mode')).toHaveAttribute('data-phase', 'listening');
  });
  test('refused by ElevenLabs, the phone’s voice reads all of it and nothing is looked for ahead', async ({ app }) => {
    await app.addInitScript(() => (globalThis.__refuse = true));
    await begin(app, { reply: PLAIN });
    const l = await heard(app);
    expect(squash(only(l, 'sound').map((x) => x.text).join(''))).toBe(squash(PLAIN));
    expect(only(l, 'ask').length).toBe(only(l, 'sound').length);
  });
});

// a call, another player, the headphones pulled out: Android pauses the sound of the page, or NeuTTS ends it
test.describe('the sound is taken in the middle', () => {
  const speaking = (app) => expect(app.locator('#voice-mode')).toHaveAttribute('data-phase', 'speaking', { timeout: 15000 });
  const paused = async (app) => {
    await expect(app.locator('#vm-status')).toHaveText('Paused – tap to talk', { timeout: 3000 });
    expect(only(await logOf(app), 'screen').at(-1).on).toBe(false);
  };
  const take = async (app) => {
    await expect.poll(async () => only(await logOf(app), 'sound').length, { timeout: 15000, intervals: [30] }).toBe(1);
    await app.evaluate(() => globalThis.__audio.pause());
    await paused(app);
  };
  test.describe('one ElevenLabs voice', () => {
    test.use({ appSettings: { elevenKey: 'k', prefs: eleven } });
    test('the screen may go dark; given back, it reads on to the end', async ({ app }) => {
      await begin(app, { reply: PLAIN, pace: 60 });
      await take(app);
      await app.waitForTimeout(600);
      await paused(app);
      await app.evaluate(() => globalThis.__audio.goOn());
      await speaking(app);
      expect(only(await logOf(app), 'screen').at(-1).on).toBe(true);
      expect(squash(only(await heard(app), 'sound').map((x) => x.text).join(''))).toBe(squash(PLAIN));
    });
    test('a tap listens, and the rest is not said', async ({ app }) => {
      await begin(app, { reply: PLAIN, pace: 60 });
      await take(app);
      await app.click('#vm-orb');
      await expect(app.locator('#voice-mode')).toHaveAttribute('data-phase', 'listening');
      await app.waitForTimeout(600);
      const l = await logOf(app);
      expect([only(l, 'sound').length, only(l, 'listen').length, only(l, 'screen').at(-1).on]).toEqual([1, 2, true]);
    });
  });
  test.describe('an agent at work', () => {
    test.use({ appSettings: { elevenKey: 'k', prefs: { ...eleven, tools: true } } });
    const steps = [`${S[0]} `, `${S.slice(1).join(' ')} ${MORE}`];
    test('a tap: it hears you, and says the rest after', async ({ app }) => {
      await begin(app, { reply: steps, cps: 100, pace: 40, slowEnd: 500 }, null);
      await expect(app.locator('#vm-status')).toHaveText('Speaking – tap to talk', { timeout: 15000 });
      await app.evaluate(() => globalThis.__audio.pause());
      await paused(app);
      const before = only(await logOf(app), 'sound').length;
      await app.click('#vm-orb');
      await expect.poll(async () => only(await logOf(app), 'listen').length).toBe(2);
      await app.evaluate(() => globalThis.__ocmSpeech.silence());
      await expect.poll(async () => only(await logOf(app), 'sound').length, { timeout: 10000 }).toBeGreaterThan(before);
      await app.click('#vm-end');
    });
  });
  test.describe('a voice made on the phone', () => {
    test.use({ appSettings: { prefs: { ttsDialogue: false, ttsEngine: 'neutts', tools: true } } });
    const neu = () => {
      const on = {};
      globalThis.__neuSaid = [];
      globalThis.__ocmNeu = {
        addListener: (n, f) => ((on[n] = f), Promise.resolve({ remove() {} })),
        status: async () => ({ engine: true, ready: true, voices: [] }),
        warm: async () => {},
        stop: async () => {},
        say: async ({ id }) => void globalThis.__neuSaid.push(id),
      };
      globalThis.__neuTaken = () => {
        const id = globalThis.__neuSaid.at(-1);
        on.neuHeld({ id });
        on.neuDone({ id, how: 'stopped', firstMs: 5 });
      };
    };
    const said = (app) => app.evaluate(() => globalThis.__neuSaid.length);
    test('nothing more is said before a tap; then it hears you, and goes on beside the work', async ({ app }) => {
      await app.addInitScript(neu);
      await begin(app, { reply: [`${S[0]} `, `${S.slice(1).join(' ')} ${MORE}`], cps: 100, slowEnd: 500 }, null);
      await expect.poll(() => said(app), { timeout: 15000, intervals: [30] }).toBeGreaterThan(0);
      const before = await said(app);
      await app.evaluate(() => globalThis.__neuTaken());
      await paused(app);
      await expect.poll(async () => only(await logOf(app), 'request').length, { timeout: 10000 }).toBe(2); // its next step: a tap does not stop it
      await app.waitForTimeout(400);
      expect(await said(app)).toBe(before);
      await app.click('#vm-orb');
      await expect.poll(async () => only(await logOf(app), 'listen').length).toBe(2);
      await app.evaluate(() => globalThis.__ocmSpeech.silence());
      await expect.poll(() => said(app), { timeout: 10000 }).toBeGreaterThan(before);
      await app.click('#vm-end');
    });
  });
});

test.describe('an agent that works in steps', () => {
  test.use({ appSettings: { elevenKey: 'k', prefs: { ...eleven, tools: true } } });
  const steps = { reply: [`${S[0]} ${S[1]} `, `${S[2]} ${S[3]}`], cps: 100, pace: 40, slowEnd: 500 };
  test('words made ahead are said though the next step has begun, and that is read from its start', async ({ app }) => {
    await begin(app, steps, null);
    const l = await heard(app);
    expect(squash(only(l, 'sound').map((x) => x.text).join(''))).toBe(squash(S.join('')));
    expect(only(l, 'ask').length).toBe(only(l, 'sound').length);
  });
  test('a tap while it speaks: it listens, and then says what it had ready', async ({ app }) => {
    await begin(app, { ...steps, reply: [`${S[0]} `, `${S.slice(1).join(' ')} ${MORE}`] }, null);
    await expect(app.locator('#vm-status')).toHaveText('Speaking – tap to talk', { timeout: 15000 });
    await expect.poll(async () => only(await logOf(app), 'ask').length, { intervals: [30] }).toBe(3);
    await app.click('#vm-orb');
    await expect.poll(async () => only(await logOf(app), 'listen').length).toBe(2);
    await app.evaluate(() => globalThis.__ocmSpeech.silence());
    await expect.poll(async () => only(await logOf(app), 'sound').length, { timeout: 10000 }).toBe(3);
    await app.waitForTimeout(100);
    const l = await logOf(app);
    expect(only(l, 'sound')[2].text).toBe(only(l, 'ask')[2].text);
    expect(only(l, 'sound')[2].text).toContain(S[2]);
    await app.click('#vm-end');
  });
});

test.describe('a translated chat', () => {
  test.use({ appSettings: { elevenKey: 'k', prefs: eleven } });
  test('is read once all of it is written: nothing is asked for before', async ({ app }) => {
    await begin(app, { reply: PLAIN, slowEnd: 800 }, { translate: { on: true, mine: 'German', theirs: 'English' } });
    await expect.poll(async () => only(await logOf(app), 'written').length, { timeout: 20000 }).toBe(1);
    const l = await logOf(app);
    expect(only(l.slice(0, l.findIndex((x) => x.what === 'written')), 'ask')).toEqual([]);
  });
});

test.describe('narrator and character, both with ElevenLabs', () => {
  test.use({ appSettings: { elevenKey: 'k', prefs: { ...eleven, ttsNarrator: { name: OTHER, engine: 'elevenlabs' } } } });
  for (const [name, switches] of [['on', {}], ['off', OLD]]) {
    test(`never more than two requests at once, each word once in its voice (${name})`, async ({ app }) => {
      await begin(app, { reply: `${STORY}\n\n${MORE}`, base: 300, switches });
      const l = await heard(app);
      const asks = only(l, 'ask');
      expect(Math.max(...asks.map((x) => x.open))).toBeLessThanOrEqual(2);
      const sounds = only(l, 'sound').map((x) => x.text);
      expect(squash(sounds.join(''))).toBe(squash(STORY + MORE));
      const said = asks.filter((x) => x.voice === VOICE).map((x) => x.text);
      expect(squash(sounds.filter((t) => said.includes(t)).join(''))).toBe(squash('Come in, the door is open, the kettle is on. You are late, and you know it, Then I will go alone, as I always do, Wait for me, please!'));
      expect(asks.length).toBe(sounds.length); // each paid for once
    });
  }
});

test.describe('the phone’s voices', () => {
  test.use({ appSettings: { prefs: { ttsDialogue: false } } });
  test('get the same pieces with and without the switch', async ({ app }) => {
    const pieces = [];
    for (const on of ['1', '0']) {
      await begin(app, { reply: PLAIN, cps: 1e6, switches: { 'voice-next-ready': on } });
      pieces.push(only(await heard(app), 'sound').map((x) => x.text));
      await app.click('#vm-end');
    }
    expect(pieces[0]).toEqual(pieces[1]);
  });
});

test.describe('a narrator and a character', () => {
  test.use({ appSettings: { prefs: { ttsDialogue: false, ttsNarrator: { name: 'Nar' } } } });
  const TALE = `${S.slice(0, 3).join(' ')} "Come in, the door is open," she says. ![Mira](imagine: Mira at a window. Rain outside.) _She waits by the door. Nobody comes._ "Well?"\n\n*She sits down. She waits.* ${S[3]} "You are late."`;
  for (const [name, switches] of [['on', { 'voice-next-ready': '0' }], ['off', OLD]]) {
    test(`the narration before the first quote ${name === 'on' ? 'begins while it is written' : 'waits for the paragraph, switched off'}`, async ({ app }) => {
      await begin(app, { reply: TALE, cps: 160, pace: 200, switches });
      const sounds = only(await heard(app), 'sound');
      const told = S.slice(0, 3).join(' ');
      if (name === 'on') expect(sounds[0].text.length).toBeLessThan(told.length);
      else expect(sounds[0].text).toBe(told);
      // the same words in the same voices, each once: no picture tag, no letter lost
      const said = (v) => squash(sounds.filter((x) => x.voice === v).map((x) => x.text).join(''));
      expect(said('Nar')).toBe(squash(`${told} she says. She waits by the door. Nobody comes. She sits down. She waits. ${S[3]}`));
      expect(said('phone')).toBe(squash('Come in, the door is open, Well? You are late.'));
    });
  }
});

// real speeds: 15 letters a second are spoken; a request takes 0.4 s and 2 ms a letter (ASSUMED, nobody measured it)
if (process.env.BENCH) {
  const runs = Number(process.env.RUNS || 5);
  const measure = async (app, name, way, o) => {
    await begin(app, { pace: 15, base: 400, per: 2, switches: way === 'old' ? OLD : {}, ...o });
    const l = await heard(app, 110000);
    const g = gaps(l);
    const row = { name, way, cps: o.cps, first: only(l, 'sound')[0].at - only(l, 'request')[0].at, silent: g.reduce((a, b) => a + b, 0), longest: Math.max(0, ...g), asks: only(l, 'ask').length, open: Math.max(0, ...only(l, 'ask').map((x) => x.open)), letters: only(l, 'sound').reduce((n, x) => n + x.n, 0) };
    fs.appendFileSync(process.env.BENCH, JSON.stringify(row) + '\n');
  };
  for (const [name, prefs, reply] of [['one ElevenLabs voice', eleven, PLAIN], ['a narrator and a character, the phone’s voices', { ttsDialogue: false, ttsNarrator: { name: 'Nar' } }, STORY]]) {
    test.describe(`bench: ${name}`, () => {
      test.use({ appSettings: { elevenKey: 'k', prefs } });
      for (let i = 0; i < runs; i++) for (const way of ['old', 'new']) test(`${way} ${i}`, async ({ app }) => {
        test.setTimeout(150000);
        await measure(app, name, way, { reply, cps: 160 });
      });
    });
  }
}
