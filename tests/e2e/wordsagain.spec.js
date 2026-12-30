// Ways to lose typed words that two more reviews of the combined branches found: a message sent while a backup is
// merged, ↪ with an edit open, an edit that came back without its file, words said in conversation mode.
import fs from 'node:fs';
import { test, expect, send } from './helpers.js';

const box = (app) => app.locator('#input');
const ready = (app) => app.waitForSelector('body[data-ready="1"]');
const restart = async (app) => {
  await app.reload();
  await ready(app);
};
const open = async (app, title) => {
  await app.click('#menu-btn');
  await app.click(`.conv-item:has-text("${title}")`);
  await expect(app.locator('.msg.user').first()).toContainText(title);
};
const idle = (app) => app.waitForFunction(() => !document.body.classList.contains('streaming'), null, { timeout: 30000 });
const dataPage = async (app) => {
  await app.click('#menu-btn');
  await app.click('#open-settings');
  await app.click('.set-item[data-page="data"]');
};

test('a message sent while a backup is merged stays in the box, and is there after the start', async ({ app }) => {
  app.on('dialog', (d) => d.accept());
  await send(app, 'Alpha chat');
  await dataPage(app);
  const [download] = await Promise.all([app.waitForEvent('download'), app.click('#move-export')]);
  const buffer = fs.readFileSync(await download.path());
  await restart(app);
  await open(app, 'Alpha chat');
  await dataPage(app);
  await app.setInputFiles('#backup-file', { name: 'backup.zip', mimeType: 'application/zip', buffer });
  await expect(app.locator('#restore-info')).toContainText('Replace');
  // a big backup: the merge's first look through what is here takes 10 s
  await app.evaluate(() => {
    const was = Object.getOwnPropertyDescriptor(IDBTransaction.prototype, 'oncomplete');
    let once = false;
    Object.defineProperty(IDBTransaction.prototype, 'oncomplete', {
      configurable: true,
      get: was.get,
      set(f) {
        was.set.call(this, f && ((e) => {
          if (once || this.mode !== 'readonly') return f.call(this, e);
          once = globalThis.__slow = true;
          setTimeout(() => f.call(this, e), 10000);
        }));
      },
    });
  });
  const loaded = app.waitForEvent('load', { timeout: 40000 });
  await app.evaluate(() => document.querySelector('#restore-merge').click());
  await app.waitForFunction(() => globalThis.__slow);
  await app.waitForTimeout(1000);
  await app.evaluate(async () => {
    for (let n = 0; n < 8 && document.querySelector('.sheet.open'); n++) {
      document.querySelectorAll('.sheet.open').forEach((x) => x.querySelector('[data-close]')?.click());
      await new Promise((r) => setTimeout(r, 300));
    }
  });
  await app.fill('#input', 'words sent meanwhile');
  await app.evaluate(() => document.querySelector('#send-btn').click());
  await expect(app.locator('#toast')).toContainText('A backup is being put back');
  await expect(box(app)).toHaveValue('words sent meanwhile');
  await expect(app.locator('.msg.user')).toHaveCount(1);
  await loaded;
  await ready(app);
  await open(app, 'Alpha chat');
  await expect(box(app)).toHaveValue('words sent meanwhile');
});

test.describe('an agent at work', () => {
  test.use({ appSettings: { prefs: { tools: true } } });
  test('↪ with an edit open sends the edit; the next message is a message of its own', async ({ app }) => {
    await send(app, 'Alpha chat');
    await app.fill('#input', 'SLOWTOOL write me a file');
    await app.click('#send-btn');
    await expect(app.locator('body')).toHaveClass(/streaming/);
    await app.locator('.msg.user').nth(1).locator('button[aria-label="Edit"]').click();
    await app.fill('#input', 'SLOWTOOL write me a blue file');
    await app.click('#steer-btn');
    await expect(app.locator('#edit-bar')).toBeHidden();
    await expect(app.locator('.msg.user').nth(1)).toContainText('a blue file', { timeout: 20000 });
    await idle(app);
    await send(app, 'a new question');
    await expect(app.locator('.msg.user')).toHaveCount(3);
    await expect(app.locator('.msg.user').first()).toContainText('Alpha chat');
  });
});

test('an edit that is open again after a restart still has its file', async ({ app }) => {
  await app.setInputFiles('#file-input', { name: 'notes.txt', mimeType: 'text/plain', buffer: Buffer.from('hello') });
  await expect(app.locator('#attachments')).toContainText('notes.txt');
  await send(app, 'Alpha chat');
  await app.locator('.msg.user').first().locator('button[aria-label="Edit"]').click();
  await app.fill('#input', 'Alpha chat, changed');
  await app.waitForTimeout(1000);
  await restart(app);
  await open(app, 'Alpha chat');
  await expect(app.locator('#edit-bar')).toBeVisible();
  await expect(box(app)).toHaveValue('Alpha chat, changed');
  await expect(app.locator('#attachments')).toContainText('notes.txt');
  await expect(app.locator('#toast')).not.toContainText('Attach again');
});

const speech = () => {
  const ls = {};
  const emit = (n, e) => (ls[n] || []).forEach((f) => f(e));
  globalThis.__heard = ['hello there', '', ''];
  globalThis.__ocmSpeech = {
    addListener: (n, f) => ((ls[n] ||= []).push(f), Promise.resolve({ remove: () => (ls[n] = ls[n].filter((x) => x !== f)) })),
    speak: async ({ id }) => void setTimeout(() => emit('speechDone', { id, how: 'done' }), 30),
    stop: async () => {},
    micPermission: async () => ({ granted: true }),
    startLive: async () => {
      const t = globalThis.__heard.shift() ?? '';
      setTimeout(() => (t ? emit('liveResult', { text: t }) : emit('liveEnd', { error: 'silence' })), 60);
    },
    stopLive: async () => {},
    listen: async () => ({ text: '' }),
    voices: async () => ({ voices: [], engines: [] }),
    keepScreen: async () => {},
  };
};
for (const edit of [false, true])
  test(`conversation mode leaves what you typed alone${edit ? ', also an edit you have open' : ''}`, async ({ app }) => {
    await app.addInitScript(speech);
    await restart(app);
    await send(app, 'Alpha chat');
    if (edit) await app.locator('.msg.user').first().locator('button[aria-label="Edit"]').click();
    await app.fill('#input', 'my long new wording');
    const b = await app.locator('#mic-btn').boundingBox();
    await app.mouse.move(b.x + 5, b.y + 5);
    await app.mouse.down();
    await app.waitForTimeout(800);
    await app.mouse.up();
    await expect(app.locator('.msg.user')).toHaveCount(2, { timeout: 15000 });
    await expect(app.locator('.msg.user').last()).toContainText('hello there');
    await expect(app.locator('.msg.user').first()).toContainText('Alpha chat');
    await expect(app.locator('.msg.assistant')).toHaveCount(2, { timeout: 15000 });
    await expect(app.locator('#voice-mode')).toHaveAttribute('data-phase', 'paused', { timeout: 20000 });
    await app.click('#vm-end');
    await expect(box(app)).toHaveValue('my long new wording');
    await expect(app.locator('#edit-bar')).toBeVisible({ visible: edit });
  });
