import { readFileSync } from 'node:fs';
import { test, expect } from './helpers.js';

// The Voice Studio (decision 664), with a stand-in for the voice engine: each part it is asked for is a tone of 0.5 s
const fake = (o = {}) => {
  const ls = {};
  const addListener = (n, f) => ((ls[n] ||= []).push(f), Promise.resolve({ remove: () => {} }));
  const g = (globalThis.__neu = { mine: o.mine || [], asked: [], said: [], files: !o.missing, wait: 0 });
  const wav = (seconds, rate = 24000) => {
    const b = new Uint8Array(44 + seconds * rate * 2);
    const v = new DataView(b.buffer);
    [...'RIFF'].forEach((c, i) => (b[i] = c.charCodeAt(0)));
    [...'WAVEfmt '].forEach((c, i) => (b[8 + i] = c.charCodeAt(0)));
    [...'data'].forEach((c, i) => (b[36 + i] = c.charCodeAt(0)));
    v.setUint32(4, b.length - 8, true);
    v.setUint32(16, 16, true);
    v.setUint16(20, 1, true);
    v.setUint16(22, 1, true);
    v.setUint32(24, rate, true);
    v.setUint32(28, rate * 2, true);
    v.setUint16(32, 2, true);
    v.setUint16(34, 16, true);
    v.setUint32(40, b.length - 44, true);
    for (let i = 0; i < seconds * rate; i++) v.setInt16(44 + i * 2, 8000 * Math.sin(i / 9), true);
    let s = '';
    for (let i = 0; i < b.length; i += 8192) s += String.fromCharCode(...b.subarray(i, i + 8192));
    return btoa(s);
  };
  globalThis.__ocmNeu = {
    addListener,
    status: async () => ({ engine: true, ready: g.files, backbone: g.files, decoder: g.files, encoder: true, bytes: 78536544, mine: g.mine.map((m) => ({ ...m })) }),
    pickFiles: async () => ((g.files = true), { added: ['x'], other: [] }),
    dropVoice: async ({ id }) => void (g.mine = g.mine.filter((m) => m.id !== id)),
    warm: async () => {},
    clip: async (x) => {
      g.asked.push(x);
      await new Promise((r) => setTimeout(r, g.wait));
      if (g.broken) throw new Error('the model is gone');
      return { data: wav(0.5) };
    },
    say: async (x) => void g.said.push(x),
    stop: async () => {},
  };
};
const MINE = [
  { id: 'my-abcdef1234', label: 'Alex', language: 'en', manner: 'calm', of: '' },
  { id: 'my-sad4567890', label: 'Alex, sad', language: 'en', manner: 'sad', of: 'my-abcdef1234' },
];
const begin = async (app, o) => {
  await app.addInitScript(fake, o);
  await app.reload();
  await app.waitForSelector('body[data-ready="1"]');
  await app.click('#menu-btn');
  await app.click('#open-settings');
  await app.click('#open-voice-studio');
  await expect(app.locator('#voice-studio')).toHaveClass(/open/);
};
const asked = (app) => app.evaluate(() => globalThis.__neu.asked);

test('words with marks become one line that can be saved as a sound file, and is still there later', async ({ app }) => {
  await begin(app, { mine: MINE });
  await expect(app.locator('#vst-voice')).toHaveValue('my-abcdef1234'); // the cloned one first
  await expect(app.locator('#vst-voice-note')).toContainText('Recorded: calm, sad');
  await expect(app.locator('#vst-make')).toBeDisabled();
  await app.fill('#vst-text', 'Good evening, everyone. [sad] He left us. [laughs] [pause 2] [soft] Keep it dayli^ght.');
  await expect(app.locator('#vst-cannot')).toContainText('[laughs]: this voice cannot make such sounds, so it is left out');
  await app.click('#vst-make');
  const line = app.locator('.vst-line');
  await expect(line).toHaveCount(1);
  await expect(line.locator('.vst-words')).toHaveText('Good evening, everyone. He left us. Keep it daylight.');
  await expect(line.locator('.cl-num')).toHaveText(/0:0[0-3]/);
  const a = await asked(app);
  expect(a.map((x) => [x.voice, x.pieces[0].text, x.take, x.keep])).toEqual([
    ['my-abcdef1234', 'Good evening, everyone.', 0, false],
    ['my-sad4567890', 'He left us.', 0, false],
    ['my-abcdef1234', 'Keep it daylight.', 0, false],
  ]);
  expect(a[2].pieces[0].lifts).toMatchObject([{ word: 'daylight', nth: 0 }]);
  // the same words again are another try
  await app.click('#vst-make');
  await expect(line).toHaveCount(2);
  expect((await asked(app)).at(-1).take).toBe(1);
  await expect(line.first()).toContainText('try 2');
  // saved: 3 × 0.5 s and 2 s of silence
  await line.first().getByText('Export').click();
  const [file] = await Promise.all([app.waitForEvent('download'), app.getByText('Save to Downloads').click()]);
  expect(file.suggestedFilename()).toBe('Alex - Good evening, everyone. He left us. Keep it daylight.wav');
  expect(readFileSync(await file.path()).length).toBe(44 + 3.5 * 48000);
  await app.reload();
  await app.waitForSelector('body[data-ready="1"]');
  await app.click('#menu-btn');
  await app.click('#open-settings');
  await app.click('#open-voice-studio');
  await expect(line).toHaveCount(2);
  await expect(app.locator('#vst-text')).toHaveValue(/^Good evening/); // and the words, to go on with
  await line.first().getByLabel('Delete this line').click();
  await app.locator('.sheet.open').getByRole('button', { name: 'Delete', exact: true }).click();
  await expect(line).toHaveCount(1);
  // Storage lists what is left
  await app.locator('#voice-studio [data-close]').click();
  await app.click('.set-item[data-page="storage"]');
  await expect(app.locator('.set-page[data-page="storage"]')).toContainText('Voice Studio (1 line)');
});

test('the buttons put a mark at the cursor, or around what is selected', async ({ app }) => {
  await begin(app);
  const box = app.locator('#vst-text');
  const at = (a, b = a) => box.evaluate((e, [x, y]) => (e.focus(), e.setSelectionRange(x, y)), [a, b]);
  const tap = (name) => app.locator('#vst-marks').getByRole('button', { name, exact: true }).click();
  await box.fill('One two three');
  await at(4);
  await tap('sad');
  await expect(box).toHaveValue('One [sad] two three');
  await box.fill('One two three');
  await at(4, 7);
  await tap('soft');
  await expect(box).toHaveValue('One [soft] two [normal] three');
  await box.fill('Daylight');
  await at(5);
  await tap('^ goes up');
  await expect(box).toHaveValue('Dayli^ght');
  await box.fill('');
  await tap('excited');
  await app.keyboard.type('Hi!');
  await expect(box).toHaveValue('[excited] Hi!');
});

test('it can be stopped; what goes wrong is said', async ({ app }) => {
  await begin(app);
  await app.evaluate(() => (globalThis.__neu.wait = 1500));
  await app.fill('#vst-text', 'One. [sad] Two. [happy] Three.');
  await app.click('#vst-make');
  await expect(app.locator('#vst-status')).toHaveText('Making part 1 of 3…');
  await app.click('#vst-make');
  await expect(app.locator('#vst-status')).toHaveText('Stopped.');
  await app.waitForTimeout(1800);
  expect(await asked(app)).toHaveLength(1);
  await expect(app.locator('.vst-line')).toHaveCount(0);
  await app.evaluate(() => Object.assign(globalThis.__neu, { wait: 0, broken: true }));
  await app.click('#vst-make');
  await expect(app.locator('#vst-status')).toHaveText('It could not be made: the model is gone');
  await expect(app.locator('#vst-make')).toHaveText('▶ Say it');
});

test('without the model files it says what to get; cloning is one tap away', async ({ app }) => {
  await begin(app, { missing: true, mine: MINE });
  await expect(app.locator('#vst-get')).toBeVisible();
  await expect(app.locator('#vst-main')).toBeHidden();
  await app.click('#vst-pick');
  await expect(app.locator('#vst-main')).toBeVisible();
  await app.click('#vst-clone');
  await expect(app.locator('#clone-sheet')).toHaveClass(/open/);
});

test('a voice is tuned here too, and Settings gets its folds back', async ({ app }) => {
  await begin(app, { mine: MINE });
  await app.selectOption('#vst-voice', 'oscar');
  await app.click('#vst-tune #vs-tune summary');
  await app.locator('#vst-tune [data-tune="live"]').evaluate((e) => ((e.value = '40'), e.dispatchEvent(new Event('change'))));
  await expect.poll(() => app.evaluate(() => globalThis.__neu.said.at(-1)?.voice)).toBe('oscar');
  await app.fill('#vst-text', 'Hello.');
  await app.click('#vst-make');
  await expect(app.locator('.vst-line')).toHaveCount(1);
  expect((await asked(app))[0].pieces[0].live).toBeGreaterThan(1.3);
  await app.locator('#voice-studio [data-close]').click();
  await expect(app.locator('.set-page[data-page="voice"] #vs-tune')).toHaveCount(1);
  await app.click('.set-item[data-page="voice"]');
  await expect(app.locator('#vs-tune')).toBeHidden(); // the phone's own voice is picked: nothing to tune
});

test('on a small screen with large text everything fits', async ({ app }) => {
  await app.setViewportSize({ width: 320, height: 640 });
  await begin(app, { mine: MINE });
  await app.evaluate(() => (document.documentElement.style.fontSize = '20px'));
  await app.fill('#vst-text', 'Good evening. [excited] You will not believe what happened today! [pause 1] [soft] But keep it to yourself.');
  await app.click('#vst-make');
  await expect(app.locator('.vst-line')).toHaveCount(1);
  const wide = await app.evaluate(() => [...document.querySelectorAll('#voice-studio .sheet-card *')].filter((e) => e.offsetParent && e.getBoundingClientRect().right > innerWidth + 1).map((e) => e.id || e.className));
  expect(wide).toEqual([]);
  if (process.env.SHOT) {
    await app.screenshot({ path: `${process.env.SHOT}/a.png` });
    await app.locator('#vst-lines').scrollIntoViewIfNeeded();
    await app.screenshot({ path: `${process.env.SHOT}/b.png` });
  }
});
