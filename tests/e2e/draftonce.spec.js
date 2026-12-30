// Decision 706: what you type is in the box once. While a queued command of a mod works, the app keeps your own words aside;
// going to another chat and back gives them to you again – and when the command was done they were put there a second time.
import { test, expect, send, MOCK } from './helpers.js';

const box = (app) => app.locator('#input');
const ready = (app) => app.waitForSelector('body[data-ready="1"]');
const newChat = async (app) => {
  await app.click('#menu-btn');
  await app.click('#drawer-new');
};
const open = async (app, title) => {
  await app.click('#menu-btn');
  await app.click(`.conv-item:has-text("${title}")`);
  await expect(app.locator('.msg.user').first()).toContainText(title);
};
const chars = async (app, text) => {
  await box(app).focus();
  await app.keyboard.press('Control+End');
  await app.keyboard.type(text);
};
const sent = async (request) => (await (await request.get(MOCK + '/__requests')).json()).filter((r) => r.messages).map((r) => r.messages.at(-1).content);
/** /slow <what> works for 4 s (what it gives back: what); a message with "slowly" in it takes a mod 2 s to look at. */
const MOD = `/*! @mod ${JSON.stringify({ id: 'slow', name: 'Slow', permissions: ['commands', 'chat'] })} */
mod.command({ name: 'slow', description: 'Slow', run: async (t) => {
  await new Promise((r) => setTimeout(r, 4000));
  if (t === 'send') return { insert: 'from the command', send: true };
  if (t === 'fill') return { insert: 'from the command' };
  return { toast: 'slow is done' };
} });
mod.on('userMessage', async (t) => { if (/slowly/.test(t)) await new Promise((r) => setTimeout(r, 2000)); return t; });`;
const slowMod = async (app, code = MOD) => {
  await app.click('#menu-btn');
  await app.click('#open-settings');
  await app.click('.set-item[data-page="tools"]');
  await app.click('#open-mods');
  await app.setInputFiles('#mod-file', { name: 'slow.js', mimeType: 'text/javascript', buffer: Buffer.from(code) });
  await expect(app.locator('#mod-install-sheet')).toHaveClass(/open/);
  await app.click('#mi-go');
  await expect(app.locator('#mod-list')).toContainText('running');
  await app.evaluate(() => document.querySelectorAll('.sheet.open [data-close]').forEach((x) => x.click()));
};
/** Two chats; in "Alpha chat" `queued` has just left the queue and works, and `draft` was in the box. */
const working = async (app, queued, draft, inBeta = null) => {
  await slowMod(app);
  await send(app, 'Beta chat');
  await newChat(app);
  await send(app, 'Alpha chat');
  let go;
  const gate = new Promise((r) => (go = r));
  await app.route('**/chat/completions', async (route) => {
    await gate;
    await route.continue().catch(() => {});
  });
  if (inBeta) {
    await open(app, 'Beta chat');
    await inBeta();
    await open(app, 'Alpha chat');
  }
  await app.fill('#input', 'question two');
  await app.click('#send-btn');
  await expect(app.locator('body')).toHaveClass(/streaming/);
  await app.fill('#input', queued);
  await app.click('#send-btn');
  await expect(app.locator('#queue-bar .queue-item')).toHaveCount(1);
  if (draft) await app.fill('#input', draft);
  go();
  await expect(app.locator('#queue-bar .queue-item')).toHaveCount(0, { timeout: 25000 });
  await expect(box(app)).toHaveValue(queued.startsWith('/') ? draft : queued); // it works now: a command beside the box, a message in it
};
const away = async (app) => {
  await open(app, 'Beta chat');
  await expect(box(app)).toHaveValue('');
};
const over = (app) => app.waitForTimeout(5000); // longer than the command

test('back in the chat while its queued command works, and writing on: your words are in the box once', async ({ app }) => {
  await working(app, '/slow', 'half typed');
  await away(app);
  await open(app, 'Alpha chat');
  await expect(box(app)).toHaveValue('half typed');
  await chars(app, ' and more');
  await expect(app.locator('#toast')).toContainText('slow is done', { timeout: 10000 });
  await app.waitForTimeout(500);
  await expect(box(app)).toHaveValue('half typed and more');
  await app.reload();
  await ready(app);
  await open(app, 'Alpha chat');
  await expect(box(app)).toHaveValue('half typed and more');
});

test('…changed to other words, they stay those; emptied, the box stays empty', async ({ app }) => {
  await working(app, '/slow', 'half typed');
  await away(app);
  await open(app, 'Alpha chat');
  await app.fill('#input', 'something else');
  await over(app);
  await expect(box(app)).toHaveValue('something else');
  await app.fill('#input', '/slow');
  await app.click('#send-btn'); // (not queued: nothing runs)
  await over(app);
  await expect(box(app)).toHaveValue('');
});

test('…and emptied while it works, the box stays empty', async ({ app }) => {
  await working(app, '/slow', 'half typed');
  await away(app);
  await open(app, 'Alpha chat');
  await app.fill('#input', '');
  await over(app);
  await expect(box(app)).toHaveValue('');
});

test('left and back twice, nothing typed: once', async ({ app }) => {
  await working(app, '/slow', 'half typed');
  for (let i = 0; i < 2; i++) {
    await away(app);
    await open(app, 'Alpha chat');
    await expect(box(app)).toHaveValue('half typed');
  }
  await over(app);
  await expect(box(app)).toHaveValue('half typed');
});

test('a command that ends while you write in another chat takes nothing from that box', async ({ app }) => {
  await working(app, '/slow', 'half typed');
  await away(app);
  await app.fill('#input', 'words for Beta');
  await over(app);
  await expect(box(app)).toHaveValue('words for Beta');
  await open(app, 'Alpha chat');
  await expect(box(app)).toHaveValue('half typed');
  await open(app, 'Beta chat');
  await expect(box(app)).toHaveValue('words for Beta');
});

for (const back of [true, false])
  test(`a command that sends something, ${back ? 'and you are back and write on' : 'and you stay away'}: sent once, in its chat, and your words stay`, async ({ app, request }) => {
    await working(app, '/slow send', 'half typed');
    await away(app);
    if (back) {
      await open(app, 'Alpha chat');
      await chars(app, ' and more');
    } else await app.fill('#input', 'words for Beta');
    await expect.poll(async () => (await sent(request)).filter((t) => t === 'from the command').length, { timeout: 15000 }).toBe(1);
    await over(app);
    await expect(box(app)).toHaveValue(back ? 'half typed and more' : 'words for Beta');
    await expect(app.locator('.msg.user')).toHaveCount(back ? 3 : 1);
    if (!back) {
      await open(app, 'Alpha chat');
      await expect(app.locator('.msg.user')).toHaveCount(3);
      await expect(box(app)).toHaveValue('half typed');
    }
    expect((await sent(request)).filter((t) => t === 'from the command')).toHaveLength(1);
  });

test('a queued message a mod looks at slowly: back and writing on, it goes out once and your words stay', async ({ app, request }) => {
  await working(app, 'think slowly', 'half typed');
  await away(app);
  await open(app, 'Alpha chat');
  await chars(app, ' and more');
  await expect(app.locator('.msg.user')).toHaveCount(3, { timeout: 10000 });
  await app.waitForTimeout(4000);
  await expect(box(app)).toHaveValue('half typed and more');
  expect((await sent(request)).filter((t) => t === 'think slowly')).toHaveLength(1);
});

test('…and what you add to it while it is looked at is not lost', async ({ app }) => {
  await working(app, 'think slowly', 'half typed');
  await chars(app, ' and this too');
  await expect(app.locator('.msg.user')).toHaveCount(3, { timeout: 10000 });
  const all = async () => `${await app.locator('.msg.user').last().innerText()}\n${await box(app).inputValue()}`;
  await expect.poll(all).toContain('and this too');
  await expect.poll(all).toContain('half typed');
});

test('a queued /polish: what it wrote is in the box, below what you were typing', async ({ app }) => {
  await send(app, 'Alpha chat');
  let go;
  const gate = new Promise((r) => (go = r));
  await app.route('**/chat/completions', async (route) => {
    if (/polish/i.test(route.request().postData() || '') && !/question two"/.test((route.request().postData() || '').slice(-60))) return route.fulfill({ status: 200, contentType: 'text/event-stream', body: `data: ${JSON.stringify({ choices: [{ delta: { content: 'I will come tomorrow.' } }] })}\n\ndata: [DONE]\n\n` });
    await gate;
    await route.continue().catch(() => {});
  });
  await app.fill('#input', 'question two');
  await app.click('#send-btn');
  await expect(app.locator('body')).toHaveClass(/streaming/);
  await app.fill('#input', '/polish i come tomorow');
  await app.click('#send-btn');
  await app.fill('#input', 'half typed');
  go();
  await expect(app.locator('#toast')).toContainText('Polished', { timeout: 25000 });
  await expect(box(app)).toHaveValue('half typed\n\nI will come tomorrow.');
  await expect(app.locator('#queue-bar .queue-item')).toHaveCount(0);
});

test('a message that waits in the next chat goes out after the command of the chat you left, and both keep your words', async ({ app, request }) => {
  await working(app, '/slow', 'half typed', async () => {
    // Beta's waits for its chat to be opened: it has a file
    await app.fill('#input', 'beta two');
    await app.click('#send-btn');
    await expect(app.locator('body')).toHaveClass(/streaming/);
    await app.setInputFiles('#file-input', { name: 'note.txt', mimeType: 'text/plain', buffer: Buffer.from('a note') });
    await expect(app.locator('#attachments')).toContainText('note.txt');
    await app.fill('#input', 'beta three');
    await app.click('#send-btn');
    await expect(app.locator('#queue-bar .queue-item')).toHaveCount(1);
    await app.fill('#input', 'words for Beta');
  });
  await open(app, 'Beta chat');
  await expect(box(app)).toHaveValue('words for Beta');
  await app.waitForTimeout(800);
  await open(app, 'Alpha chat');
  await expect(box(app)).toHaveValue('half typed');
  await over(app);
  await expect(box(app)).toHaveValue('half typed');
  await open(app, 'Beta chat');
  await expect(app.locator('.msg.user')).toHaveCount(3, { timeout: 15000 });
  await expect(app.locator('.msg.user').last()).toContainText('beta three');
  await expect(box(app)).toHaveValue('words for Beta');
  await expect.poll(async () => (await sent(request)).filter((t) => JSON.stringify(t).includes('beta three')).length).toBe(1);
});

for (const [when, at] of [['while you are away', 0], ['when you are back', 1], ['when you wrote on', 2]])
  test(`the app closes ${when}, the command still working: your words are there, once`, async ({ app }) => {
    await working(app, '/slow', 'half typed');
    await away(app);
    if (at) await open(app, 'Alpha chat');
    if (at > 1) {
      await chars(app, ' and more');
      await app.waitForTimeout(1000);
    }
    await app.reload();
    await ready(app);
    await open(app, 'Alpha chat');
    // (the command was not over: it is there again too, to be sent once more)
    await expect(box(app)).toHaveValue(`/slow\n\nhalf typed${at > 1 ? ' and more' : ''}`);
  });

test.describe('a queued /review', () => {
  test.use({ appSettings: { prefs: { tools: true } } });
  /** The chat's reply is being written, /review waits, and you typed on. → lets the reply go on; the review itself is held. */
  const waits = async (app) => {
    const gates = [];
    await app.route('**/chat/completions', async (route) => {
      await new Promise((r) => gates.push(r));
      await route.continue().catch(() => {});
    });
    await app.fill('#input', 'question two');
    await app.click('#send-btn');
    await expect(app.locator('body')).toHaveClass(/streaming/);
    await app.fill('#input', '/review');
    await app.click('#send-btn');
    await expect(app.locator('#queue-bar .queue-item')).toHaveCount(1);
    await app.fill('#input', 'half typed');
    await expect.poll(() => gates.length).toBe(1);
    return () => gates[0]();
  };

  test('it is in the chat when it works, and the box is yours; the app closes: neither comes twice', async ({ app }) => {
    await send(app, `Alpha chat DOCALLS ${JSON.stringify([['write_file', { path: 'app.js', content: 'while (true) {}\n' }]])}`);
    const go = await waits(app);
    await go();
    await expect(app.locator('.msg.user').last()).toContainText('/review', { timeout: 20000 });
    await expect(app.locator('body')).toHaveClass(/streaming/);
    await expect(box(app)).toHaveValue('half typed');
    await chars(app, ' and more');
    await app.waitForTimeout(1000);
    await app.reload();
    await ready(app);
    await open(app, 'Alpha chat');
    await expect(app.locator('.msg.user', { hasText: '/review' })).toHaveCount(1);
    await expect(box(app)).toHaveValue('half typed and more');
  });

  test('nothing to review: it waits in the queue, your words stay', async ({ app }) => {
    await send(app, 'Alpha chat');
    const go = await waits(app);
    await go();
    await expect(app.locator('.msg.assistant')).toHaveCount(2);
    await expect(app.locator('body')).not.toHaveClass(/streaming/, { timeout: 20000 });
    await app.waitForTimeout(1500);
    await expect(app.locator('.msg.user', { hasText: '/review' })).toHaveCount(0);
    await expect(app.locator('#queue-bar .queue-item')).toHaveCount(1);
    await expect(box(app)).toHaveValue('half typed');
  });
});

test.describe('sent from the box, not from the queue (decisions 706 and 713 together)', () => {
  const tap = async (app, text) => {
    await app.fill('#input', text);
    await app.click('#send-btn');
  };

  test('a typed command ends while a message from the queue is got ready: that one goes out as it is, your words and what the command made are in the box', async ({ app, request }) => {
    await slowMod(app, MOD.replace('setTimeout(r, 2000)', 'setTimeout(r, 5000)'));
    await send(app, 'Alpha chat');
    let go;
    const gate = new Promise((r) => (go = r));
    await app.route('**/chat/completions', async (route) => {
      await gate;
      await route.continue().catch(() => {});
    });
    await tap(app, '/slow fill');
    await tap(app, 'question two');
    await expect(app.locator('body')).toHaveClass(/streaming/);
    await tap(app, 'think slowly');
    await expect(app.locator('#queue-bar .queue-item')).toHaveCount(1);
    await app.fill('#input', 'half typed');
    await app.waitForTimeout(1200);
    go();
    await expect(box(app)).toHaveValue('think slowly', { timeout: 3000 }); // it left the queue, and the command still works
    await expect(app.locator('.msg.user')).toHaveCount(3, { timeout: 15000 });
    await expect(box(app)).toHaveValue('half typed from the command');
    const all = (await sent(request)).filter((t) => t.includes('think slowly'));
    expect(all).toHaveLength(1);
    expect(all[0]).not.toContain('from the command');
  });

  test('a typed command that sends something, and you are in another chat by then: not sent there, it waits in its own chat', async ({ app, request }) => {
    await slowMod(app);
    await send(app, 'Beta chat');
    await newChat(app);
    await send(app, 'Alpha chat');
    await tap(app, '/slow send');
    await away(app);
    await app.fill('#input', 'words for Beta');
    await over(app);
    await expect(box(app)).toHaveValue('words for Beta');
    await expect(app.locator('.msg.user')).toHaveCount(1);
    await open(app, 'Alpha chat');
    await expect(box(app)).toHaveValue('from the command');
    await expect(app.locator('.msg.user')).toHaveCount(1);
    expect((await sent(request)).filter((t) => t.includes('from the command'))).toHaveLength(0);
  });

  test('you write on after Send, and the app closes once it is sent: those words are there, once', async ({ app }) => {
    await slowMod(app);
    await send(app, 'Alpha chat');
    await tap(app, 'think slowly');
    await chars(app, ' my next words');
    await expect(app.locator('.msg.user')).toHaveCount(2, { timeout: 10000 });
    await expect(box(app)).toHaveValue('my next words');
    await app.waitForTimeout(1000);
    await app.reload();
    await ready(app);
    await open(app, 'Alpha chat');
    await expect(box(app)).toHaveValue('my next words');
    await expect(app.locator('.msg.user')).toHaveCount(2);
  });

  test('an edited message a mod looks at slowly: what you write on goes below what was in the box before the edit', async ({ app }) => {
    await slowMod(app);
    await send(app, 'Alpha chat');
    await app.fill('#input', 'half typed');
    await app.locator('.msg.user').last().locator('button[aria-label="Edit"]').click();
    await expect(box(app)).toHaveValue('Alpha chat');
    await tap(app, 'Alpha chat, slowly');
    await chars(app, ' and more');
    await expect(app.locator('.msg.user').last()).toContainText('Alpha chat, slowly', { timeout: 10000 });
    await expect(box(app)).toHaveValue('half typed\n\nand more');
    await expect(app.locator('.msg.user').last()).not.toContainText('and more');
  });
});
