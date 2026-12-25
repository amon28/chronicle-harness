import { test, expect, send } from './helpers.js';

// NeuTTS Mini 1, the voice made on the phone (decision 655), with a stand-in for its plugin
const fake = (o = {}) => {
  const ls = {};
  const emit = (n, e) => (ls[n] || []).forEach((f) => f(e));
  const addListener = (n, f) => ((ls[n] ||= []).push(f), Promise.resolve({ remove: () => (ls[n] = ls[n].filter((x) => x !== f)) }));
  const g = (globalThis.__neu = { files: !!o.files, said: [], phone: [], warm: [], opened: [], fail: false });
  globalThis.open = (u) => (g.opened.push(u), null);
  const heard = o.heard || [];
  globalThis.__ocmNeu = {
    addListener,
    status: async () => ({ engine: true, ready: g.files, backbone: g.files, decoder: g.files, bytes: g.files ? 78536544 : 0 }),
    pickFiles: async () => {
      emit('neuImport', { name: 'neutts-backbone-q8_0.gguf', done: 20000000, total: 54083840 });
      await new Promise((r) => setTimeout(r, 400));
      if (g.fail) throw new Error('neutts-decoder.gguf is not a model file – was the download finished?');
      g.files = true;
      return { added: ['neutts-backbone-q8_0.gguf', 'neutts-decoder-q8_0.gguf'], other: [] };
    },
    forget: async () => void (g.files = false),
    warm: async (x) => void g.warm.push(x.voice),
    say: async (x) => {
      g.said.push(x);
      setTimeout(() => emit('neuDone', { id: x.id, how: 'done', loadMs: 300, firstMs: 80, makeMs: 500, soundMs: 4000, takes: x.pieces[0].takes > 1 ? 3 : 1, lifts: x.pieces.flatMap((p) => p.lifts || []).length, lifted: x.pieces.flatMap((p) => p.lifts || []).length }), 60);
    },
    stop: async () => {},
  };
  globalThis.__ocmSpeech = {
    addListener,
    speak: async (x) => (g.phone.push(x.text), void setTimeout(() => emit('speechDone', { id: x.id, how: 'done' }), 20)),
    stop: async () => {},
    micPermission: async () => ({ granted: true }),
    startLive: async () => {
      const t = heard.shift() ?? '';
      setTimeout(() => (t ? emit('liveResult', { text: t }) : emit('liveEnd', { error: 'silence' })), 40);
    },
    stopLive: async () => {},
    voices: async () => ({ voices: [], engines: [{ name: 'g', label: 'Google' }], engine: 'g' }),
  };
};
const begin = async (app, o) => {
  await app.addInitScript(fake, o);
  await app.reload();
  await app.waitForSelector('body[data-ready="1"]');
};
const voicePage = async (app) => {
  await app.click('#menu-btn');
  await app.click('#open-settings');
  await app.click('.set-item[data-page="voice"]');
};
const neu = (app) => app.evaluate(() => globalThis.__neu);

test('its files are picked in Settings, a voice is tried, and the speed is shown', async ({ app }) => {
  await begin(app);
  await voicePage(app);
  await expect(app.locator('#vs-neu')).toBeHidden();
  await app.selectOption('#vs-engine', 'neutts');
  await expect(app.locator('#vs-neu-get')).toBeVisible();
  await expect(app.locator('#vs-install')).toBeHidden();
  await app.click('#vs-neu-page');
  expect((await neu(app)).opened).toEqual(['https://huggingface.co/neuphonic/neutts-mini-1/tree/main']);
  // a broken download is said, and can be tried again
  await app.evaluate(() => (globalThis.__neu.fail = true));
  await app.click('#vs-neu-pick');
  await expect(app.locator('#vs-neu-note')).toContainText('Copying neutts-backbone-q8_0.gguf');
  await expect(app.locator('#vs-neu-note')).toContainText('was the download finished?');
  await app.evaluate(() => (globalThis.__neu.fail = false));
  await app.click('#vs-neu-pick');
  await expect(app.locator('#vs-neu-note')).toContainText('Ready');
  await expect(app.locator('#vs-neu-get')).toBeHidden();
  await expect(app.locator('#vs-status')).toHaveText('20 voices in 8 languages');
  await app.selectOption('#vs-voice', 'lena');
  await app.click('#vs-test');
  await expect(app.locator('#vs-neu-note')).toContainText('First sound after 0.08 s · 4.0 s of speech made in 0.50 s (8.0× faster than it is said)');
  expect((await neu(app)).said[0]).toMatchObject({ voice: 'lena', lang: 'de' });
  expect((await neu(app)).said[0].pieces.map((p) => p.text).join(' ')).toMatch(/^Ach, da bist du ja!/);
  // and they go again
  await app.click('#vs-neu-forget');
  await app.click('.choice:has-text("Delete"), button:has-text("Delete"):visible >> nth=-1');
  await expect(app.locator('#vs-neu-get')).toBeVisible();
});

test('a voice is tuned: heard at once, kept for that voice alone, and put back (decision 657)', async ({ app }) => {
  await begin(app, { files: true });
  await voicePage(app);
  await expect(app.locator('#vs-tune')).toBeHidden();
  await app.selectOption('#vs-engine', 'neutts');
  await expect(app.locator('#vs-tune')).toBeVisible();
  await app.selectOption('#vs-voice', 'oscar');
  await app.click('#vs-tune summary');
  const slide = (id, v) => app.locator(`[data-tune="${id}"]`).evaluate((x, v) => ((x.value = v), x.dispatchEvent(new Event('input')), x.dispatchEvent(new Event('change'))), v);
  // the last sentence of the sample is a plain one: it is said as it is set
  const how = async () => (await neu(app)).said.at(-1)?.pieces.at(-1);
  await slide('live', '100');
  await expect.poll(how).toEqual({ text: expect.stringMatching(/everything\.$/), voice: 'oscar', live: 2.5, rhythm: 1, like: 1, pace: 1, pauses: 1, detail: 1, takes: 1 });
  await slide('rhythm', '-100');
  await expect.poll(how).toMatchObject({ live: 2.5, rhythm: 0.6 });
  await slide('pace', '-100');
  await slide('pauses', '100');
  await expect.poll(how).toMatchObject({ pace: 0.7, pauses: 2 });
  await app.check('#vs-tune-best');
  await expect.poll(how).toMatchObject({ takes: 4, detail: 1 });
  await expect(app.locator('#vs-neu-note')).toContainText('the best of 3 tries');
  await app.check('#vs-tune-fine');
  await expect.poll(how).toMatchObject({ live: 2.5, detail: 2, takes: 4 });
  await expect(app.locator('#vs-tune-now')).toHaveText('– changed');
  await app.selectOption('#vs-voice', 'lena');
  await expect(app.locator('#vs-tune-now')).toHaveText('– as it was made');
  await expect(app.locator('[data-tune="live"]')).toHaveValue('0');
  await expect(app.locator('#vs-tune-fine')).not.toBeChecked();
  await app.selectOption('#vs-voice', 'oscar');
  await expect(app.locator('#vs-tune-fine')).toBeChecked();
  await expect(app.locator('[data-tune="live"]')).toHaveValue('100');
  await expect(app.locator('[data-tune="rhythm"]')).toHaveValue('-100');
  if (process.env.SHOT) await app.locator('#vs-tune').screenshot({ path: process.env.SHOT });
  await app.click('#vs-tune-reset');
  await expect(app.locator('[data-tune="live"]')).toHaveValue('0');
  await expect.poll(how).toMatchObject({ live: 1, rhythm: 1, like: 1, pace: 1, pauses: 1, detail: 1, takes: 1 });
  await expect(app.locator('#vs-tune-fine')).not.toBeChecked();
  // the words are acted out (decision 658), until that is switched off
  const lives = async () => new Set((await neu(app)).said.at(-1).pieces.map((p) => p.live)).size;
  await expect(app.locator('#vs-act')).toBeChecked();
  await app.uncheck('#vs-act');
  await expect.poll(async () => (await neu(app)).said.at(-1).pieces.map((p) => p.text).join(' ')).toContain('stopped waiting');
  expect(await lives()).toBe(1);
  await app.check('#vs-act');
  await expect.poll(lives).toBeGreaterThan(1);
});

test('words that go up are written down for a voice, heard, and kept for it alone (decision 661)', async ({ app }) => {
  await begin(app, { files: true });
  await voicePage(app);
  await expect(app.locator('#vs-lift')).toBeHidden();
  await app.selectOption('#vs-engine', 'neutts');
  await app.selectOption('#vs-voice', 'oscar');
  await expect(app.locator('#vs-lift-now')).toHaveText('none');
  await app.click('#vs-lift summary');
  const last = async () => (await neu(app)).said.at(-1)?.pieces;
  // the ^ by its button, where the cursor is
  const box = app.locator('#vs-lift-words');
  await box.pressSequentially('broad dayli');
  await app.click('#vs-lift-mark');
  await box.pressSequentially('ght');
  await expect(box).toHaveValue('broad dayli^ght');
  await expect(app.locator('#vs-lift-now')).toHaveText('1 written down');
  await app.click('#vs-lift-hear');
  await expect.poll(last).toMatchObject([{ text: 'broad daylight.', voice: 'oscar', lifts: [{ word: 'daylight', nth: 0, up: 4 }] }]);
  await app.locator('#vs-lift-up').evaluate((x) => ((x.value = '7'), x.dispatchEvent(new Event('input')), x.dispatchEvent(new Event('change'))));
  await expect(app.locator('#vs-lift-num')).toHaveText('+7');
  await expect.poll(async () => (await last())[0].lifts[0].up).toBe(7);
  await expect(app.locator('#vs-neu-note')).toContainText('1 word went up');
  if (process.env.SHOT) await app.locator('#vs-lift').screenshot({ path: process.env.SHOT });
  await app.selectOption('#vs-voice', 'amelia');
  await expect(app.locator('#vs-lift-now')).toHaveText('none');
  await expect(box).toHaveValue('');
  await app.check('#vs-lift-last');
  await expect(app.locator('#vs-lift-now')).toHaveText('the last word');
  await expect.poll(async () => (await last()).at(-1).lifts?.at(-1)?.word).toBe('everything'); // the usual sample
  await app.selectOption('#vs-voice', 'oscar');
  await expect(box).toHaveValue('broad dayli^ght');
  await expect(app.locator('#vs-lift-up')).toHaveValue('7');
  await box.fill('');
  await expect(app.locator('#vs-lift-now')).toHaveText('none');
});

test.describe('picked as the engine', () => {
  test.use({ appSettings: { prefs: { ttsEngine: 'neutts', ttsVoice: 'oscar', ttsSkipActions: true } } });
  test('conversation mode loads it ahead and speaks with it', async ({ app }) => {
    await begin(app, { files: true, heard: ['hello there'] });
    await app.fill('#input', '/voice');
    await app.click('#send-btn');
    await expect(app.locator('#voice-mode')).toHaveAttribute('data-phase', 'paused', { timeout: 20000 });
    const g = await neu(app);
    expect(g.warm).toEqual(['oscar']);
    expect(g.said.map((x) => x.pieces.map((p) => p.text).join(' ')).join(' ')).toContain('Reply 1.');
    expect(g.said.every((x) => x.voice === 'oscar')).toBe(true);
    expect(g.said[0].patience).toBe(2000); // decision 660
    expect(g.said.slice(1).every((x) => x.patience === 0)).toBe(true);
    expect(g.phone).toEqual([]);
  });
  // decision 658: what the character does is not read, and still heard in how it speaks
  test('a roleplay reply is said in the mood its actions show', async ({ app }) => {
    const t = Date.now();
    const rp = (id, act) => ({ id, title: id, createdAt: t, updatedAt: t, personaId: 'roleplay', messages: [{ role: 'user', content: 'Hi', at: t }, { role: 'assistant', content: `*${act}* "The bus comes at nine, and I will be on it."`, at: t, personaId: 'roleplay' }] });
    await app.evaluate(async (convs) => {
      await new Promise((res) => {
        const r = indexedDB.open('chronicle');
        r.onsuccess = () => {
          const tx = r.result.transaction('conversations', 'readwrite');
          for (const c of convs) tx.objectStore('conversations').put(c);
          tx.oncomplete = res;
        };
      });
    }, [rp('Sad one', 'She starts crying, tears running down her cheeks as she sobs.'), rp('Plain one', 'She puts the cup on the table.')]);
    await begin(app, { files: true });
    const read = async (title) => {
      await app.click('#menu-btn');
      await app.click('.mode-tab[data-mode="rp"]');
      await app.click(`.conv-title:has-text("${title}")`);
      const n = (await neu(app)).said.length;
      await app.locator('.msg.assistant').last().locator('[aria-label="Read aloud"]').click();
      await expect.poll(async () => (await neu(app)).said.length).toBeGreaterThan(n);
      return (await neu(app)).said[n].pieces.at(-1);
    };
    expect((await read('Plain one')).pace).toBe(1);
    expect((await read('Sad one')).pace).toBe(0.9);
    // decision 660: the chat read from the first message on: what comes next is got ready, and is not waited for
    const n = (await neu(app)).said.length;
    await app.locator('.msg.user').first().locator('[aria-label="More"]').click();
    await app.click('#mm-speak-from');
    await expect.poll(async () => (await neu(app)).said.length).toBe(n + 2);
    const [a, b] = (await neu(app)).said.slice(n);
    expect([a.patience, b.patience]).toEqual([4000, 0]);
    expect(a.next.pieces).toEqual(b.pieces);
  });
  test('without its files the phone’s voice reads, and it says why', async ({ app }) => {
    await begin(app, { files: false });
    await send(app, 'hello');
    await app.locator('.msg.assistant').last().locator('[aria-label="Read aloud"]').click();
    await expect(app.locator('#toast')).toContainText('model files are not on this phone yet');
    await expect.poll(async () => (await neu(app)).phone.join(' ')).toContain('Reply');
    expect((await neu(app)).said).toEqual([]);
  });
});
