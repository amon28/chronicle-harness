// Decisions 706 and 713 joined: from the tap on Send the app remembers the chat, the box, what is attached and the edit. What
// you write, attach or open after that is yours, and what a mod's command made goes to your words in its own chat.
import { test, expect, send } from './helpers.js';
const install = (app, m, code) =>
  app.evaluate(async ({ m, code }) => {
    const p = globalThis.__ocmMods.confirmInstall({ manifest: { version: '1.0.0', permissions: [], ...m }, code, source: 'file' });
    document.querySelector('#mi-go').click();
    return p;
  }, { m, code });
const line = (o) => `data: ${JSON.stringify(o)}\n\n`;
const answer = (text) => ({ status: 200, contentType: 'text/event-stream', body: line({ choices: [{ delta: { content: text } }] }) + line({ choices: [{ delta: {}, finish_reason: 'stop' }] }) + 'data: [DONE]\n\n' });
const slow = (app, code = `({ insert: 'MADE' })`, ms = 2500) =>
  install(app, { id: 'slow', name: 'Slow', permissions: ['commands'] }, `mod.command({ name: 'slow', run: async () => { mod.log('ran'); await new Promise((r) => setTimeout(r, ${ms})); return ${code}; } });`);
const reader = (app, ms = 1500) => install(app, { id: 'read', name: 'Read', permissions: ['chat'] }, `mod.on('userMessage', async (t) => { await new Promise((r) => setTimeout(r, ${ms})); return t + ' (read)'; });`);
const runs = (app) => app.evaluate(() => globalThis.__ocmMods.modHost.instance('slow').logs.length);
const open = async (app, name) => {
  await app.click('#menu-btn');
  await app.locator('.conv-item', { hasText: name }).first().click();
  await expect(app.locator('.msg.user').first()).toContainText(name);
};
const two = async (app) => {
  await send(app, 'other chat');
  await app.click('#menu-btn');
  await app.click('#drawer-new');
  await send(app, 'this chat');
};
const box = (app) => app.locator('#input').inputValue();
const users = (app) => app.locator('.msg.user').allInnerTexts();
const queue = (app) => app.locator('#queue-bar .queue-item').allInnerTexts();
const holdOn = async (app, word) => {
  const h = { go: null };
  await app.route('**/chat/completions', async (route) => {
    if (!h.done && (route.request().postData() || '').includes(word)) await new Promise((r) => (h.go = () => ((h.done = true), r())));
    await route.fulfill(answer('Fine.'));
  });
  return h;
};
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
const pic = (name) => ({ name, mimeType: 'image/png', buffer: PNG });

const thumbs = (app) => app.locator('#attachments .thumb');
const tap = async (app, text) => {
  await app.fill('#input', text);
  await app.click('#send-btn');
};
const type = async (app, text) => {
  await app.locator('#input').press('End');
  await app.locator('#input').pressSequentially(text);
};
const edit = (app, n) => app.evaluate((n) => [...[...document.querySelectorAll('.msg.user')].at(n).querySelectorAll('.act')].find((b) => /edit/i.test(b.title + b.ariaLabel)).click(), n);
/** The chat's reply is held: what is sent now waits in the queue until h.go(). */
const held = async (app) => {
  const h = await holdOn(app, 'hold me');
  await tap(app, 'hold me');
  await expect.poll(() => !!h.go).toBe(true);
  return h;
};
/** /slow ends 0.3 s after a mod began to read "queued one", which takes 1.5 s. */
const both = (app, goes) =>
  install(app, { id: 'slow', name: 'Slow', permissions: ['commands', 'chat'] }, `let done; mod.command({ name: 'slow', run: async () => { mod.log('ran'); await new Promise((r) => (done = r)); return { insert: 'MADE', send: ${goes} }; } }); mod.on('userMessage', async (t) => { if (t.includes('queued one')) { setTimeout(() => done && done(), 300); await new Promise((r) => setTimeout(r, 1500)); } return t; });`);

for (const goes of [true, false])
  test(`a typed command ends while a message from the queue is got ready (${goes ? 'to send' : 'to insert'}): that one goes out, what it made is after your words`, async ({ app }) => {
    await send(app, 'this chat');
    await both(app, goes);
    await tap(app, '/slow');
    await expect.poll(() => runs(app)).toBe(1);
    const h = await held(app);
    await tap(app, 'queued one');
    await app.fill('#input', 'my draft');
    h.go();
    await expect(app.locator('.msg.user')).toHaveCount(3, { timeout: 10000 });
    await expect(app.locator('#input')).toHaveValue('my draft MADE');
    expect((await users(app)).map((t) => /queued one|hold me|this chat/.exec(t)?.[0])).toEqual(['this chat', 'hold me', 'queued one']);
    expect((await users(app)).join()).not.toContain('MADE');
    expect(await queue(app)).toEqual([]);
  });

test('a command from the queue, and the next chat has a draft: that stays, and what it made is in its own chat', async ({ app }) => {
  await two(app);
  await slow(app);
  await open(app, 'other chat');
  await app.fill('#input', 'precious draft');
  await open(app, 'this chat');
  const h = await held(app);
  await tap(app, '/slow');
  h.go();
  await expect.poll(() => runs(app)).toBe(1);
  await open(app, 'other chat');
  await app.waitForTimeout(3500);
  expect(await box(app)).toBe('precious draft');
  await open(app, 'this chat');
  expect(await box(app)).toBe('MADE');
  await open(app, 'other chat');
  expect(await box(app)).toBe('precious draft');
});

test('a command from the queue, in its chat: the box is yours meanwhile, Send works, and what it made is below your words', async ({ app }) => {
  await send(app, 'this chat');
  await slow(app);
  const h = await held(app);
  await tap(app, '/slow');
  await app.fill('#input', 'my draft');
  h.go();
  await expect.poll(() => runs(app)).toBe(1);
  await expect(app.locator('#input')).toHaveValue('my draft');
  await app.click('#send-btn');
  await expect(app.locator('.msg.user')).toHaveCount(3, { timeout: 1500 });
  await type(app, 'typed');
  await expect(app.locator('#input')).toHaveValue('typed\n\nMADE', { timeout: 6000 });
  expect(await queue(app)).toEqual([]);
});

test('a command from the queue that sends: before what waits behind it; one that fails waits in the queue again', async ({ app }) => {
  await send(app, 'this chat');
  await slow(app, `({ insert: 'MADE', send: true })`);
  const h = await held(app);
  await tap(app, '/slow');
  await tap(app, 'behind it');
  await app.fill('#input', 'my draft');
  h.go();
  await expect(app.locator('.msg.user')).toHaveCount(4, { timeout: 12000 });
  expect((await users(app)).map((t) => /MADE|behind it/.exec(t)?.[0]).slice(2)).toEqual(['MADE', 'behind it']);
  await expect(app.locator('#input')).toHaveValue('my draft');
  await expect(app.locator('body.streaming')).toHaveCount(0);
  await install(app, { id: 'slow', name: 'Slow', permissions: ['commands'] }, `mod.command({ name: 'slow', run: async () => { mod.log('ran'); throw new Error('no luck'); } });`);
  h.done = false;
  const h2 = await held(app);
  await tap(app, '/slow');
  await app.fill('#input', 'my draft');
  h2.go();
  await expect(app.locator('#toast')).toContainText('no luck', { timeout: 6000 });
  await expect(app.locator('#queue-bar .queue-item')).toHaveCount(1);
  expect(await box(app)).toBe('my draft');
});

test('typed right after a command: your words without it, so that Send does not run it again', async ({ app }) => {
  await send(app, 'this chat');
  await slow(app);
  await tap(app, '/slow');
  await expect.poll(() => runs(app)).toBe(1);
  await type(app, ' my next words');
  await expect(app.locator('#input')).toHaveValue('my next words MADE', { timeout: 6000 });
});

test('a command that only shows a message leaves what you type as it is, with its space and the caret', async ({ app }) => {
  await send(app, 'this chat');
  await slow(app, `({ toast: 'done' })`);
  await tap(app, '/slow');
  await expect.poll(() => runs(app)).toBe(1);
  await app.fill('#input', '');
  await type(app, 'hello ');
  await expect(app.locator('#toast')).toContainText('done', { timeout: 6000 });
  await app.locator('#input').pressSequentially('world');
  expect(await box(app)).toBe('hello world');
  await tap(app, '/slow');
  await expect.poll(() => runs(app)).toBe(2);
  await app.fill('#input', 'one three');
  await app.evaluate(() => document.querySelector('#input').setSelectionRange(4, 4));
  await app.waitForTimeout(3000);
  await app.locator('#input').pressSequentially('two ');
  expect(await box(app)).toBe('one two three');
});

test('a command typed in a new chat, then another chat is opened: what it made waits for the next new chat', async ({ app }) => {
  await send(app, 'other chat');
  await slow(app);
  await app.fill('#input', 'precious draft');
  await app.click('#menu-btn');
  await app.click('#drawer-new');
  await tap(app, '/slow');
  await expect.poll(() => runs(app)).toBe(1);
  await open(app, 'other chat');
  await app.waitForTimeout(3500);
  expect(await box(app)).toBe('precious draft');
  await app.click('#menu-btn');
  await app.click('#drawer-new');
  await expect(app.locator('#input')).toHaveValue('MADE');
});

test('an edit opened while a mod reads a new message: the message is new, the edit stays open, and nothing comes twice', async ({ app }) => {
  await send(app, 'this chat');
  await send(app, 'second one');
  await reader(app);
  await tap(app, 'brand new');
  await edit(app, 0);
  await expect(app.locator('#edit-bar')).toBeVisible();
  await expect(app.locator('.msg.user')).toHaveCount(3, { timeout: 6000 });
  await expect(app.locator('.msg.user').first()).toContainText('this chat');
  await expect(app.locator('.msg.user').last()).toContainText('brand new (read)');
  await expect(app.locator('#edit-bar')).toBeVisible();
  expect(await box(app)).toBe('this chat');
  await app.click('#edit-cancel');
  expect(await box(app)).toBe('');
});

test('…and one opened while a message from the queue is read: your draft is back when it ends', async ({ app }) => {
  await send(app, 'this chat');
  await reader(app);
  const h = await held(app);
  await tap(app, 'queued one');
  await app.fill('#input', 'my draft');
  h.go();
  await expect(app.locator('#input')).toHaveValue('queued one', { timeout: 6000 });
  await edit(app, 0);
  await expect(app.locator('.msg.user')).toHaveCount(3, { timeout: 6000 });
  await expect(app.locator('.msg.user').last()).toContainText('queued one (read)');
  expect(await box(app)).toBe('this chat');
  await app.click('#edit-cancel');
  expect(await box(app)).toBe('my draft');
});

test('words that begin like the ones just sent keep all their letters', async ({ app }) => {
  await send(app, 'this chat');
  await reader(app);
  await tap(app, 'no');
  await app.fill('#input', '');
  await type(app, 'now do the other');
  await expect(app.locator('.msg.user').last()).toContainText('no (read)', { timeout: 6000 });
  expect(await box(app)).toBe('now do the other');
});

test.describe('pictures', () => {
  test.use({ appSettings: { model: 'kimi-k3' } });
  test('a typed command that sends does not take the picture of a message from the queue', async ({ app }) => {
    await send(app, 'this chat');
    await both(app, true);
    await tap(app, '/slow');
    await expect.poll(() => runs(app)).toBe(1);
    const h = await held(app);
    await app.setInputFiles('#file-input', pic('two.png'));
    await expect(thumbs(app)).toHaveCount(1);
    await tap(app, 'queued one');
    h.go();
    await expect(app.locator('.msg.user')).toHaveCount(3, { timeout: 10000 });
    await expect(app.locator('.msg.user').last()).toContainText('queued one');
    await expect(app.locator('.msg.user').last().locator('img')).toHaveCount(1);
    await expect(app.locator('#input')).toHaveValue('MADE');
  });

  for (const how of ['a new message', 'an edit', 'one from the queue'])
    test(`${how}: a picture attached while a mod reads it is for your next message`, async ({ app }) => {
      await send(app, 'this chat');
      await reader(app);
      if (how === 'one from the queue') {
        const h = await held(app);
        await tap(app, 'words only');
        h.go();
        await expect(app.locator('#input')).toHaveValue('words only', { timeout: 6000 });
      } else {
        if (how === 'an edit') await edit(app, 0);
        await tap(app, 'words only');
      }
      await app.setInputFiles('#file-input', pic('two.png'));
      await expect(app.locator('.msg.user').last()).toContainText('words only (read)', { timeout: 6000 });
      await expect(app.locator('.msg.user').last().locator('img')).toHaveCount(0);
      await expect(thumbs(app)).toHaveCount(1);
      await expect(app.locator('body.streaming')).toHaveCount(0);
      await tap(app, 'with it');
      await expect(app.locator('.msg.user').last()).toContainText('with it (read)', { timeout: 6000 });
      await expect(app.locator('.msg.user').last().locator('img')).toHaveCount(1);
    });

  test('…also while the files of the chat are read', async ({ app }) => {
    await send(app, 'this chat');
    await app.addInitScript(() => {
      const d = Object.getOwnPropertyDescriptor(IDBTransaction.prototype, 'oncomplete');
      Object.defineProperty(IDBTransaction.prototype, 'oncomplete', { ...d, set(f) {
        const ws = this.mode === 'readonly' && [...this.objectStoreNames].includes('workspaces');
        d.set.call(this, ws && f ? (e) => setTimeout(() => f.call(this, e), 5000) : f);
      } });
    });
    await app.reload();
    await app.waitForSelector('body[data-ready="1"]');
    await open(app, 'this chat');
    await app.setInputFiles('#file-input', pic('one.png'));
    await expect(thumbs(app)).toHaveCount(1);
    await tap(app, 'look at one');
    await app.waitForTimeout(300);
    await app.setInputFiles('#file-input', pic('two.png'));
    await expect(app.locator('.msg.user')).toHaveCount(2, { timeout: 20000 });
    await expect(app.locator('.msg.user').last().locator('img')).toHaveCount(1);
    await expect(thumbs(app)).toHaveCount(1);
  });
});

test('a quote added while the message is translated is for your next message', async ({ app }) => {
  let hold = null;
  await app.click('#menu-btn');
  await app.click('#open-personas');
  await app.setInputFiles('#card-file', { name: 'Mara.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify({ spec: 'chara_card_v2', spec_version: '2.0', data: { name: 'Mara', description: 'Mara keeps the lighthouse.', personality: '', scenario: '', first_mes: 'Hello there.', mes_example: '' } })) });
  await expect(app.locator('#persona-list .persona-title', { hasText: 'Mara' })).toBeVisible();
  await app.evaluate(() => document.querySelectorAll('.sheet.open').forEach((x) => x.querySelector('[data-close]')?.click()));
  await app.click('.persona-pick:has-text("Mara")');
  await app.click('#cv-chat');
  await app.click('#persona-name-btn');
  await app.click('#tr-box > summary');
  await app.selectOption('#tr-mine', 'English');
  await app.selectOption('#tr-theirs', 'Spanish');
  await app.locator('#tr-on').check({ force: true });
  await app.evaluate(() => document.querySelectorAll('.sheet.open').forEach((x) => x.querySelector('[data-close]')?.click()));
  await expect(app.locator('.msg.assistant').first()).toContainText('[English]');
  await send(app, 'first words');
  await app.waitForTimeout(1000);
  await app.route('**/chat/completions', async (route) => {
    if ((route.request().postData() || '').includes('You translate messages') && (route.request().postData() || '').includes('second words')) await new Promise((r) => (hold = r));
    await route.fallback();
  });
  await app.fill('#input', 'second words');
  await app.click('#send-btn');
  await expect.poll(() => !!hold).toBe(true);
  await app.evaluate(() => {
    const node = [...document.querySelectorAll('#messages > .msg.assistant .md p')].at(-1);
    const r = document.createRange();
    r.selectNodeContents(node);
    getSelection().removeAllRanges();
    getSelection().addRange(r);
  });
  await app.locator('#select-bar button', { hasText: 'Quote' }).click();
  await expect(app.locator('#attachments .quote-chip')).toHaveCount(1);
  hold();
  await expect(app.locator('.msg.user')).toHaveCount(2);
  await expect(app.locator('.msg.user').last().locator('blockquote')).toHaveCount(0);
  await expect(app.locator('#attachments .quote-chip')).toHaveCount(1);
});

// ---------- the review of the two joined: a command from the queue keeps what it carried, and a reply that runs holds nothing ----------
const SENDS = `({ insert: 'MADE', send: true })`;
test.describe('a command from the queue, with a picture', () => {
  test.use({ appSettings: { model: 'kimi-k3' } });
  const queued = async (app, text) => {
    const h = await held(app);
    await app.setInputFiles('#file-input', pic('two.png'));
    await expect(thumbs(app)).toHaveCount(1);
    await tap(app, text);
    await expect(thumbs(app)).toHaveCount(0);
    return h;
  };
  test('it sends: the picture goes with what it made', async ({ app }) => {
    await send(app, 'this chat');
    await slow(app, SENDS, 300);
    const h = await queued(app, '/slow');
    h.go();
    await expect(app.locator('.msg.user')).toHaveCount(3, { timeout: 8000 });
    await expect(app.locator('.msg.user').last()).toContainText('MADE');
    await expect(app.locator('.msg.user').last().locator('img')).toHaveCount(1);
    await expect(thumbs(app)).toHaveCount(0);
  });
  for (const cmd of ['/slow', '/plan', '/guide sadder'])
    test(`${cmd} sends nothing of yours: the picture is in the box again`, async ({ app }) => {
      await send(app, 'this chat');
      await slow(app, `({ toast: 'done' })`, 300);
      const h = await queued(app, cmd);
      await app.fill('#input', 'my draft');
      h.go();
      await expect(app.locator('#queue-bar .queue-item')).toHaveCount(0, { timeout: 6000 });
      await expect(thumbs(app)).toHaveCount(1);
      await expect(app.locator('#input')).toHaveValue('my draft');
    });
  test('…and with its chat, when you left that', async ({ app }) => {
    await two(app);
    await slow(app, `({ toast: 'done' })`, 1500);
    const h = await queued(app, '/slow');
    h.go();
    await expect.poll(() => runs(app)).toBe(1);
    await open(app, 'other chat');
    await expect(app.locator('#toast')).toContainText('done', { timeout: 6000 });
    await expect(thumbs(app)).toHaveCount(0);
    await open(app, 'this chat');
    await expect(thumbs(app)).toHaveCount(1);
  });
  test('the files of the chat cannot be read: the message waits in the queue, your draft is back, and it is said', async ({ app }) => {
    await send(app, 'this chat');
    await app.addInitScript(() => {
      const get = IDBObjectStore.prototype.get;
      IDBObjectStore.prototype.get = function (...a) {
        if (this.name === 'workspaces') throw new Error('disk trouble');
        return get.apply(this, a);
      };
    });
    await app.reload();
    await app.waitForSelector('body[data-ready="1"]');
    await open(app, 'this chat');
    const h = await queued(app, 'look at it');
    await app.fill('#input', 'my precious draft');
    h.go();
    await expect(app.locator('#toast')).toContainText('waits in the queue', { timeout: 6000 });
    expect(await box(app)).toBe('my precious draft');
    expect((await queue(app)).join()).toContain('look at it');
    await expect(thumbs(app)).toHaveCount(0);
  });
});

test('an edit that is a command, sent while a reply runs: it is still that edit', async ({ app }) => {
  await send(app, 'this chat');
  await send(app, 'second one');
  await slow(app, SENDS, 300);
  await held(app);
  await edit(app, 0);
  await tap(app, '/slow');
  await expect(app.locator('.msg.user').first()).toContainText('MADE', { timeout: 8000 });
  await expect(app.locator('.msg.user')).toHaveCount(1);
});

for (const how of ['from the queue', 'typed, and you sent something else meanwhile'])
  test(`a command that sends a text with its own name runs once: ${how}`, async ({ app }) => {
    await send(app, 'this chat');
    await slow(app, `({ insert: '/slow down please', send: true })`, 2000);
    if (how === 'from the queue') {
      const h = await held(app);
      await tap(app, '/slow');
      h.go();
    } else {
      await tap(app, '/slow');
      const h = await held(app);
      await app.fill('#input', '/slow'); // the command stands in the box again when it ends
      await expect(app.locator('#queue-bar .queue-item')).toHaveCount(1, { timeout: 6000 });
      h.go();
    }
    await expect(app.locator('.msg.user')).toHaveCount(3, { timeout: 8000 });
    await expect(app.locator('.msg.user').last()).toContainText('/slow down please');
    await app.waitForTimeout(1500);
    expect(await runs(app)).toBe(1);
  });

test('the box emptied after Send: what you type then is all yours, also when it begins with the same word', async ({ app }) => {
  await send(app, 'this chat');
  await reader(app);
  await tap(app, 'ok');
  await app.fill('#input', '');
  await type(app, 'ok then do it');
  await expect(app.locator('.msg.user').last()).toContainText('ok (read)', { timeout: 6000 });
  await expect(app.locator('.msg.user')).toHaveCount(2);
  expect(await box(app)).toBe('ok then do it');
});

test('typed on while the app has a message from the queue in the box: only your words stay', async ({ app }) => {
  await send(app, 'this chat');
  await reader(app);
  const h = await held(app);
  await tap(app, 'queued one');
  await app.fill('#input', 'my dra');
  h.go();
  await expect(app.locator('#input')).toHaveValue('queued one', { timeout: 6000 });
  await type(app, 'ft is long');
  await expect(app.locator('.msg.user').last()).toContainText('queued one (read)', { timeout: 6000 });
  expect(await box(app)).toBe('my dra\n\nft is long');
});

for (const [sent, more, left] of [
  ['こんにちは。', '元気ですか', '元気ですか'],
  ['สวัสดีครับ!', 'ขอบคุณมาก', 'ขอบคุณมาก'],
  ['Hello there.', 'And this', 'And this'],
  ['see example.', 'com now', 'see example.com now'],
  ['it costs 3.', '50 today', 'it costs 3.50 today'],
  ['use Node.', 'JS then', 'use Node.JS then'],
])
  test(`“${sent}” is sent and “${more}” typed right behind it: “${left}” stays`, async ({ app }) => {
    await send(app, 'this chat');
    await reader(app, 1200);
    await tap(app, sent);
    await type(app, more);
    await expect(app.locator('.msg.user').last()).toContainText('(read)', { timeout: 6000 });
    expect(await box(app)).toBe(left);
  });

test('a second edit opened, or the first one cancelled, while a message from the queue is read: no words of the first in the box', async ({ app }) => {
  await send(app, 'first one');
  await send(app, 'second two');
  await reader(app);
  for (const [n, then] of [[4, 'the other'], [5, 'cancel']]) {
    const h = await held(app);
    await tap(app, 'queued one');
    await app.fill('#input', 'my draft');
    await edit(app, 0);
    await app.fill('#input', 'first one edited');
    h.go();
    await expect(app.locator('#input')).toHaveValue('queued one', { timeout: 8000 });
    if (then === 'the other') await edit(app, 1);
    else await app.click('#edit-cancel');
    await expect(app.locator('.msg.user').last()).toContainText('queued one (read)', { timeout: 6000 });
    expect(await box(app)).toBe(then === 'the other' ? 'second two' : 'my draft');
    if (then === 'the other') await app.click('#edit-cancel');
    expect(await box(app)).toBe('my draft');
    await expect(app.locator('body.streaming')).toHaveCount(0);
    if (n === 4) await app.fill('#input', '');
  }
});

/** Every reply from now on waits until go(); n: how many were asked for. */
const waits = async (app) => {
  const h = { n: 0, go: null };
  const gate = new Promise((r) => (h.go = r));
  await app.route('**/chat/completions', async (route) => {
    h.n++;
    await gate;
    await route.fulfill(answer('Fine.')).catch(() => {});
  });
  return h;
};
for (const what of ['', '/guide sadder']) {
  test(`${what || '▶▶'}: Stop ends the reply, and a double tap starts one`, async ({ app }) => {
    await send(app, 'this chat');
    await app.waitForTimeout(400);
    const h = await waits(app);
    await app.fill('#input', what);
    await app.evaluate(() => { const b = document.querySelector('#send-btn'); b.click(); b.click(); setTimeout(() => b.click(), 150); });
    await app.waitForTimeout(700);
    expect(h.n).toBe(1);
    await expect(app.locator('body.streaming')).toHaveCount(1);
    await app.click('#send-btn');
    await expect(app.locator('body.streaming')).toHaveCount(0, { timeout: 3000 });
    expect(h.n).toBe(1);
    h.go();
  });
  test(`${what || '▶▶'}: Send works in another chat meanwhile, and in this one it waits in the queue`, async ({ app }) => {
    await two(app);
    await app.waitForTimeout(400);
    const h = await waits(app);
    await tap(app, what);
    await expect.poll(() => h.n).toBe(1);
    await tap(app, 'behind it');
    await expect(app.locator('#queue-bar .queue-item')).toHaveCount(1);
    await open(app, 'other chat');
    await tap(app, 'meanwhile here');
    await expect(app.locator('.msg.user')).toHaveCount(2, { timeout: 3000 });
    h.go();
  });
}
test('a command that empties the box, tapped twice, does not carry on as well', async ({ app }) => {
  await send(app, 'this chat');
  await send(app, 'no, shorter');
  await app.waitForTimeout(400);
  const h = await waits(app);
  await app.fill('#input', '/learn');
  await app.evaluate(() => { const b = document.querySelector('#send-btn'); b.click(); b.click(); setTimeout(() => b.click(), 150); });
  await app.waitForTimeout(700);
  await expect(app.locator('body.streaming')).toHaveCount(0);
  await tap(app, 'next words'); // …and while it reads the chat, Send works
  await expect(app.locator('.msg.user')).toHaveCount(3, { timeout: 3000 });
  h.go();
});

// ---- the second look at 713 ----
for (const how of ['/impersonate', 'the ✍ button'])
  test(`Send while the model writes your line (${how}) stops the writing, and sends nothing`, async ({ app }) => {
    await send(app, 'this chat');
    await app.evaluate(() => {
      const real = globalThis.fetch;
      globalThis.fetch = async (u, o) => {
        if (!String(u?.url || u).includes('/chat/completions')) return real(u, o);
        const enc = new TextEncoder(), signal = o?.signal || u?.signal;
        globalThis.__asked = (globalThis.__asked || 0) + 1;
        const words = ['I ', 'walk ', 'to ', 'the ', 'old ', 'door.'];
        return new Response(new ReadableStream({
          async start(c) {
            signal?.addEventListener('abort', () => { globalThis.__aborted = true; try { c.error(new DOMException('x', 'AbortError')); } catch {} });
            for (const w of words) { if (globalThis.__aborted) return; c.enqueue(enc.encode(`data: ${JSON.stringify({ choices: [{ delta: { content: w } }] })}\n\n`)); await new Promise((r) => setTimeout(r, 500)); }
            if (globalThis.__aborted) return;
            c.enqueue(enc.encode('data: [DONE]\n\n')); c.close();
          },
        }), { status: 200, headers: { 'content-type': 'text/event-stream' } });
      };
    });
    if (how === '/impersonate') await tap(app, how);
    else await app.evaluate(() => document.getElementById('cmp-impersonate').click());
    await expect(app.locator('#input')).toHaveValue(/I walk/);
    await app.click('#send-btn');
    await expect(app.locator('body.streaming')).toHaveCount(0, { timeout: 2000 });
    await app.waitForTimeout(3500);
    expect(await box(app)).toMatch(/^I walk( to)?( the)?$/); // what came stays, as yours to change
    expect(await users(app)).toHaveLength(1);
    await expect(app.locator('#queue-bar .queue-item')).toHaveCount(0);
    expect(await app.evaluate(() => [globalThis.__asked, !!globalThis.__aborted])).toEqual([1, true]);
  });
test('typing in an edit while a new message is read does not bring that message back into the box', async ({ app }) => {
  await send(app, 'this chat');
  await reader(app, 1500);
  await tap(app, 'thinkover');
  await edit(app, 0);
  await type(app, ' x');
  await expect(app.locator('.msg.user')).toHaveCount(2, { timeout: 6000 });
  await app.waitForTimeout(500);
  await app.click('#edit-cancel');
  expect(await box(app)).toBe('');
});
test.describe('Enter sends', () => {
  test.use({ appSettings: { prefs: { enterSends: true } } });
  test('Enter twice on an empty box carries on once, and does not stop it', async ({ app }) => {
    await send(app, 'this chat');
    await app.waitForTimeout(400);
    const h = await waits(app);
    await app.locator('#input').focus();
    await app.keyboard.press('Enter');
    await app.keyboard.press('Enter');
    await app.waitForTimeout(700);
    expect(h.n).toBe(1);
    await expect(app.locator('body.streaming')).toHaveCount(1);
    h.go();
  });
});
test.describe('an edit with a picture', () => {
  test.use({ appSettings: { model: 'kimi-k3', prefs: { tools: true } } });
  test('that becomes a command does not hang its old picture on your draft', async ({ app }) => {
    await app.setInputFiles('#file-input', pic('one.png'));
    await expect(thumbs(app)).toHaveCount(1);
    await send(app, 'this chat');
    const h = await held(app);
    await app.fill('#input', 'my draft');
    await edit(app, 0);
    await tap(app, '/plan');
    h.go();
    await app.waitForTimeout(2500);
    expect(await box(app)).toBe('my draft');
    await expect(thumbs(app)).toHaveCount(0);
    await expect(app.locator('.msg.user').first().locator('img')).toHaveCount(1);
  });
});
for (const c of ['/plan', '# my dog is Rex', '/compact'])
  test(`a message that waits behind a queued ${c} is sent after it`, async ({ app }) => {
    await send(app, 'this chat');
    const h = await held(app);
    await tap(app, c);
    await tap(app, 'next one');
    await app.fill('#input', 'my draft');
    h.go();
    await expect(app.locator('.msg.user', { hasText: 'next one' })).toHaveCount(1, { timeout: 8000 });
    await expect(app.locator('#queue-bar .queue-item')).toHaveCount(0);
    expect(await box(app)).toBe('my draft');
  });
