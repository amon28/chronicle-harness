// Words you typed and did not send are never lost, and never land in another chat. research/bench/words-kept runs this
// file against the old and the new code; the names start with the idea they belong to.
import { chromium, devices } from '@playwright/test';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test, expect, send, MOCK } from './helpers.js';

const box = (app) => app.locator('#input');
const ready = (app) => app.waitForSelector('body[data-ready="1"]');
const restart = async (app) => {
  await app.reload();
  await ready(app);
};
const newChat = async (app) => {
  await app.click('#menu-btn');
  await app.click('#drawer-new');
};
const open = async (app, title) => {
  await app.click('#menu-btn');
  await app.click(`.conv-item:has-text("${title}")`);
  await expect(app.locator('.msg.user').first()).toContainText(title);
};
const deleteOpen = async (app) => {
  await app.click('#menu-btn');
  await app.click('.conv-item.active .conv-more');
  await app.click('#cm-delete');
};
const drafts = (app) => app.evaluate(() => JSON.parse(localStorage.getItem('ocm_chatstate') || '{}'));

test.describe('draft-own-chat', () => {
  test('after a restart each draft is in its own chat', async ({ app }) => {
    await send(app, 'Alpha chat');
    await newChat(app);
    await send(app, 'Beta chat');
    await app.fill('#input', 'words for beta');
    await open(app, 'Alpha chat');
    await app.fill('#input', 'words for alpha');
    await restart(app);
    await expect(box(app)).toHaveValue(''); // the app starts with a new chat: they were in its box, one tap from being sent
    await expect(app.locator('#unsent-bars')).toContainText('Unsent message in “Alpha chat”');
    await open(app, 'Beta chat');
    await expect(box(app)).toHaveValue('words for beta');
    await app.click('#unsent-bars button:has-text("Open")');
    await expect(app.locator('.msg.user').first()).toContainText('Alpha chat');
    await expect(box(app)).toHaveValue('words for alpha');
    await expect(app.locator('#unsent-bars')).toHaveCount(0);
  });

  test('words typed in a new chat do not replace the draft of the chat you open, and come back in the next new chat', async ({ app }) => {
    await send(app, 'Beta chat');
    await app.fill('#input', 'words for beta');
    await newChat(app);
    await app.fill('#input', 'typed in a new chat');
    await open(app, 'Beta chat');
    await expect(box(app)).toHaveValue('words for beta');
    await newChat(app);
    await expect(box(app)).toHaveValue('typed in a new chat');
    await open(app, 'Beta chat');
    await expect(box(app)).toHaveValue('words for beta');
    await restart(app); // and with the app closed in between
    await expect(box(app)).toHaveValue('typed in a new chat');
    await open(app, 'Beta chat');
    await expect(box(app)).toHaveValue('words for beta');
  });

  test('a long draft keeps its end', async ({ app }) => {
    const long = 'a'.repeat(30000) + 'END';
    await send(app, 'Alpha chat');
    await app.fill('#input', long);
    await newChat(app);
    await open(app, 'Alpha chat');
    expect(await box(app).inputValue()).toBe(long);
  });

  test('a deleted chat takes its draft with it', async ({ app }) => {
    await send(app, 'Alpha chat');
    await app.fill('#input', 'words for alpha');
    await newChat(app);
    await open(app, 'Alpha chat');
    app.on('dialog', (d) => d.accept());
    await deleteOpen(app);
    await expect(app.locator('.msg.user')).toHaveCount(0);
    await expect(box(app)).toHaveValue('');
    await expect.poll(async () => JSON.stringify(await drafts(app))).not.toContain('words for alpha');
    await restart(app);
    await expect(box(app)).toHaveValue('');
  });

  test('sent words do not come back as a draft when the app is killed right after', async ({ app }) => {
    await send(app, 'Alpha chat');
    await app.fill('#input', 'a second message');
    await app.waitForFunction(() => localStorage.getItem('ocm_draft')); // stored while you typed
    await app.click('#send-btn');
    await expect(app.locator('.msg.user')).toHaveCount(2);
    expect(await app.evaluate(() => localStorage.getItem('ocm_draft'))).toBe(null);
  });

  test('the line above the box is there at every start, until you open the chat', async ({ app }) => {
    await send(app, 'Alpha chat');
    await app.fill('#input', 'words for alpha');
    for (let i = 0; i < 3; i++) {
      await restart(app);
      await expect(box(app)).toHaveValue('');
      await expect(app.locator('#unsent-bars')).toContainText('Unsent message in “Alpha chat”');
    }
    await app.click('#unsent-bars button:has-text("Open")');
    await expect(box(app)).toHaveValue('words for alpha');
    await newChat(app);
    await restart(app); // seen, and left there: an ordinary draft
    await expect(app.locator('#unsent-bars')).toHaveCount(0);
    await open(app, 'Alpha chat');
    await expect(box(app)).toHaveValue('words for alpha');
  });

  test('a chat that a restored backup removed: its words and its queue go with it, not into the new chat', async ({ app }) => {
    app.on('dialog', (d) => d.accept());
    const dataPage = async () => {
      await app.click('#menu-btn');
      await app.click('#open-settings');
      await app.click('.set-item[data-page="data"]');
    };
    await dataPage();
    const [download] = await Promise.all([app.waitForEvent('download'), app.click('#move-export')]);
    const buffer = fs.readFileSync(await download.path()); // a backup from before these chats
    await restart(app);
    await send(app, 'Beta chat');
    await app.fill('#input', 'secret draft');
    await newChat(app);
    await send(app, 'Alpha chat');
    await held(app);
    await app.fill('#input', 'question two');
    await app.click('#send-btn');
    await expect(app.locator('body')).toHaveClass(/streaming/);
    await app.fill('#input', 'secret queued');
    await app.click('#send-btn');
    await app.fill('#input', 'secret typed');
    await app.setInputFiles('#backup-file', { name: 'backup.zip', mimeType: 'application/zip', buffer });
    await expect(app.locator('#restore-info')).toContainText('Replace');
    await Promise.all([app.waitForEvent('load', { timeout: 20000 }), app.evaluate(() => document.querySelector('#restore-replace').click())]);
    await ready(app);
    await expect.poll(() => app.evaluate(() => JSON.stringify(localStorage))).not.toContain('secret');
    await expect(box(app)).toHaveValue('');
    await expect(app.locator('#unsent-bars')).toHaveCount(0);
  });
});

const queued = (app) => app.evaluate(() => localStorage.getItem('ocm_queues') || '');
/** A reply that goes on until it is let go. */
const held = async (app) => {
  let go;
  const gate = new Promise((r) => (go = r));
  await app.route('**/chat/completions', async (route) => {
    await gate;
    await route.continue().catch(() => {});
  });
  return go;
};
const requests = async (request) => (await (await request.get(globalThis.__MOCK + '/__requests')).json()).filter((r) => r.messages);
const idle = (app) => app.waitForFunction(() => !document.body.classList.contains('streaming'), null, { timeout: 30000 });

test.describe('queue-kept', () => {
  test('a queued message is a draft of its chat after a restart, before what was in the box, and is not sent', async ({ app, request }) => {
    await send(app, 'Alpha chat');
    await held(app);
    await app.fill('#input', 'question two');
    await app.click('#send-btn');
    await expect(app.locator('body')).toHaveClass(/streaming/);
    for (const t of ['queued one', 'queued two']) {
      await app.fill('#input', t);
      await app.click('#send-btn');
    }
    await expect(app.locator('#queue-bar .queue-item')).toHaveCount(2);
    expect(await queued(app)).toContain('queued two'); // at once: no event comes before a kill
    await app.fill('#input', 'half typed');
    const n = (await requests(request)).length;
    await restart(app);
    await expect(box(app)).toHaveValue('');
    await expect(app.locator('#unsent-bars')).toContainText('Unsent message in “Alpha chat”');
    await open(app, 'Alpha chat');
    await expect(box(app)).toHaveValue('queued one\n\nqueued two\n\nhalf typed');
    await app.waitForTimeout(1500);
    expect((await requests(request)).length).toBe(n);
    await expect(app.locator('.msg.user')).toHaveCount(2);
    expect(await queued(app)).toBe('');
  });

  test('words typed while a queued command works stay in the box', async ({ app }) => {
    await send(app, 'Alpha chat');
    const go = await held(app);
    await app.fill('#input', 'question two');
    await app.click('#send-btn');
    await expect(app.locator('body')).toHaveClass(/streaming/);
    await app.fill('#input', '/guide she tells the truth');
    await app.click('#send-btn');
    await expect(app.locator('#queue-bar .queue-item')).toHaveCount(1);
    await app.fill('#input', 'half typed');
    const again = await held(app); // the reply that /guide asks for is held too
    go();
    await expect(app.locator('#queue-bar .queue-item')).toHaveCount(0, { timeout: 25000 });
    await expect(app.locator('body')).toHaveClass(/streaming/);
    await expect(box(app)).toHaveValue('half typed'); // at once, not when that reply ends
    await app.fill('#input', 'half typed and more');
    again();
    await idle(app);
    await expect(box(app)).toHaveValue('half typed and more');
    await expect.poll(() => queued(app)).toBe('');
  });

  test('an edit of your own message is open again after a restart, as you changed it', async ({ app }) => {
    await send(app, 'Alpha chat');
    await app.locator('.msg.user').first().locator('button[aria-label="Edit"]').click();
    await app.fill('#input', 'Alpha chat, with many new words');
    await app.waitForTimeout(1000);
    await restart(app);
    await open(app, 'Alpha chat');
    await expect(app.locator('#edit-bar')).toBeVisible();
    await expect(box(app)).toHaveValue('Alpha chat, with many new words');
    await app.click('#edit-cancel');
    await restart(app);
    await open(app, 'Alpha chat');
    await expect(app.locator('#edit-bar')).toBeHidden();
    await expect(box(app)).toHaveValue('');
  });

  test('a queued message that went out is not kept, and went out once', async ({ app, request }) => {
    const go = await held(app);
    await app.fill('#input', 'Alpha chat');
    await app.click('#send-btn');
    await expect(app.locator('body')).toHaveClass(/streaming/);
    await app.fill('#input', 'queued one');
    await app.click('#send-btn');
    await app.fill('#input', 'half typed');
    go();
    await expect(app.locator('.msg.user')).toHaveCount(2, { timeout: 25000 });
    await idle(app);
    await expect.poll(() => queued(app)).toBe('');
    await restart(app);
    await open(app, 'Alpha chat');
    await expect(box(app)).toHaveValue('half typed');
    await expect(app.locator('.msg.user')).toHaveCount(2);
    expect((await requests(request)).filter((r) => r.messages.at(-1).content === 'queued one')).toHaveLength(1);
  });

  test('one removed with ✕, one in a temporary chat and one in a deleted chat are not kept', async ({ app }) => {
    app.on('dialog', (d) => d.accept());
    await held(app);
    await app.fill('#input', 'Alpha chat');
    await app.click('#send-btn');
    await expect(app.locator('body')).toHaveClass(/streaming/);
    await app.fill('#input', 'queued one');
    await app.click('#send-btn');
    await app.click('#queue-bar .queue-x');
    expect(await queued(app)).toBe('');
    await app.fill('#input', 'queued two');
    await app.click('#send-btn');
    await deleteOpen(app);
    await expect(app.locator('.msg.user')).toHaveCount(0);
    expect(await queued(app)).toBe('');
    await app.click('#drawer-temp'); // (the side menu is still open)
    await app.fill('#input', 'temporary');
    await app.click('#send-btn');
    await expect(app.locator('body')).toHaveClass(/streaming/);
    await app.fill('#input', 'queued three');
    await app.click('#send-btn');
    await expect(app.locator('#queue-bar .queue-item')).toHaveCount(1);
    await app.evaluate(() => window.dispatchEvent(new Event('pagehide')));
    expect(await queued(app)).toBe('');
  });

  test('an attached file is named, to be attached again', async ({ app }) => {
    await send(app, 'Alpha chat');
    await held(app);
    await app.fill('#input', 'question two');
    await app.click('#send-btn');
    await expect(app.locator('body')).toHaveClass(/streaming/);
    await app.setInputFiles('#file-input', { name: 'notes.txt', mimeType: 'text/plain', buffer: Buffer.from('hello') });
    await expect(app.locator('#attachments')).toContainText('notes.txt');
    await app.fill('#input', 'read this');
    await app.click('#send-btn');
    await restart(app);
    await expect(app.locator('#unsent-bars')).toContainText('Attach again: notes.txt');
    await open(app, 'Alpha chat');
    await expect(box(app)).toHaveValue('read this');
    await expect(app.locator('#toast')).toContainText('notes.txt');
  });

  // An edit goes out at once, except from a chat that is not on screen: it waits there until you open it
  const waitingEdit = async (app) => {
    await send(app, 'Alpha chat');
    await app.evaluate(
      () =>
        new Promise((res) => {
          globalThis.__ocmChatsReq().onsuccess = (e) => {
            const c = e.target.result[0];
            localStorage.setItem('ocm_queues', JSON.stringify({ [c.id]: [{ text: 'Alpha chat, said better', edit: { index: 0, at: c.messages[0].at } }] }));
            res();
          };
        }),
    );
  };
  test('an edit that waited is open again, and sending it changes that message', async ({ app }) => {
    await waitingEdit(app);
    await restart(app);
    await expect(app.locator('#unsent-bars')).toContainText('Alpha chat');
    await open(app, 'Alpha chat');
    await expect(app.locator('#edit-bar')).toBeVisible();
    await expect(box(app)).toHaveValue('Alpha chat, said better');
    await send(app, 'Alpha chat, said better');
    await expect(app.locator('.msg.user')).toHaveCount(1);
    expect(await queued(app)).toBe('');
  });
  test('an edit that waited is kept until you send or cancel it, as you changed it', async ({ app }) => {
    await waitingEdit(app);
    await restart(app);
    await open(app, 'Alpha chat');
    await expect(box(app)).toHaveValue('Alpha chat, said better');
    await app.fill('#input', 'Alpha chat, said best');
    await restart(app); // closed with the edit open: it was gone
    await expect(app.locator('#unsent-bars')).toContainText('Alpha chat');
    await open(app, 'Alpha chat');
    await expect(app.locator('#edit-bar')).toBeVisible();
    await expect(box(app)).toHaveValue('Alpha chat, said best');
    await open(app, 'Alpha chat'); // tapped again in the list: still the edit
    await expect(app.locator('#edit-bar')).toBeVisible();
    await newChat(app);
    await open(app, 'Alpha chat'); // and after another chat: once
    await expect(box(app)).toHaveValue('Alpha chat, said best');
    await expect(app.locator('#unsent-bars')).toHaveCount(0);
    await app.click('#edit-cancel');
    await expect(box(app)).toHaveValue('');
    expect(await queued(app)).toBe('');
    await restart(app);
    await expect(app.locator('#unsent-bars')).toHaveCount(0);
  });
  test('an edit whose message is gone is shown to copy, never put into the box', async ({ app }) => {
    await waitingEdit(app);
    await app.evaluate(() => localStorage.setItem('ocm_queues', localStorage.getItem('ocm_queues').replace(/"at":\d+/, '"at":1')));
    await restart(app);
    await open(app, 'Alpha chat');
    await expect(box(app)).toHaveValue('');
    await expect(app.locator('#unsent-bars')).toContainText('said better');
    expect(await queued(app)).toContain('said better'); // still kept, until you copied it or threw it away
    await app.click('#unsent-bars button:has-text("Copy")');
    await expect(app.locator('#unsent-bars')).toHaveCount(0);
    expect(await queued(app)).toBe('');
  });

  test('a locked chat: its words wait in it, and the line above the box says only its name for the list', async ({ app }) => {
    await send(app, 'My diary');
    await newChat(app);
    await app.evaluate(
      () =>
        new Promise((res) => {
          indexedDB.open('chronicle').onsuccess = (o) => {
            const s = o.target.result.transaction('conversations', 'readwrite').objectStore('conversations');
            s.getAll().onsuccess = (e) => {
              const c = { ...e.target.result[0], locked: true, lockName: 'Recipes' };
              localStorage.setItem('ocm_queues', JSON.stringify({ [c.id]: [{ text: 'about monday', files: ['divorce-papers.pdf'] }] }));
              s.put(c).onsuccess = res;
            };
          };
        }),
    );
    await app.addInitScript(() => {
      globalThis.__asked = 0;
      globalThis.__ocmLock = { state: async () => ({ possible: true, on: false, after: 60000, secret: true, locked: false }), set: async (o) => o, ask: async () => (globalThis.__asked++, { ok: true, why: '' }), chat: async () => {}, addListener: async () => ({ remove() {} }) };
    });
    await restart(app);
    await expect(box(app)).toHaveValue('');
    await expect(app.locator('#unsent-bars')).toContainText('Unsent message in “Recipes”');
    await expect(app.locator('#unsent-bars')).not.toContainText(/diary|monday|divorce/);
    await app.click('#unsent-bars button:has-text("Open")');
    await expect(box(app)).toHaveValue('about monday');
    await expect(app.locator('#toast')).toContainText('Attach again: divorce-papers.pdf');
    expect(await app.evaluate(() => globalThis.__asked)).toBe(1);
  });

  test.describe('an agent at work', () => {
    test.use({ appSettings: { prefs: { tools: true } } });
    test('words steered in are kept until its next step has them', async ({ app }) => {
      await app.fill('#input', 'SLOWTOOL write me a file');
      await app.click('#send-btn');
      await expect(app.locator('body')).toHaveClass(/streaming/);
      await app.fill('#input', 'use blue');
      await app.click('#steer-btn');
      expect(await queued(app)).toContain('use blue');
      await expect(app.locator('.steer-note')).toContainText('use blue');
      await expect.poll(() => queued(app)).toBe('');
      await idle(app);
      expect(await queued(app)).toBe('');
    });
  });
});

test.describe('reply-edit-kept', () => {
  const edit = (app, n = 0) => app.locator('.msg.assistant').nth(n).locator('button[aria-label="Edit"]').first().click();
  const field = (app) => app.locator('textarea.edit-reply');

  test.describe('with learning on', () => {
    test.use({ appSettings: { prefs: { learn: true } } });
    test('a note that comes under the reply does not close the edit', async ({ app }) => {
      let go;
      const gate = new Promise((r) => (go = r));
      await app.route('**/chat/completions', async (route) => {
        if (/Keep your own long-term memory/.test(route.request().postData() || '')) await gate;
        await route.continue().catch(() => {});
      });
      await send(app, 'my name is Alex and I like apples a lot');
      await edit(app);
      await field(app).fill('words of an edit');
      await field(app).evaluate((t) => t.setSelectionRange(5, 5));
      const learnt = app.waitForResponse((r) => /Keep your own long-term memory/.test(r.request().postData() || ''));
      go();
      await (await learnt).finished();
      await app.waitForTimeout(800);
      await expect(field(app)).toHaveValue('words of an edit');
      await app.keyboard.type('new '); // the keyboard is still in it
      await expect(field(app)).toHaveValue('wordsnew  of an edit');
      await app.locator('.edit-box .primary-btn').click();
      await expect(app.locator('.msg.assistant').first()).toContainText('wordsnew of an edit');
      await expect(app.locator('.msg.assistant').first()).toContainText(/learned his name/); // and the note is there now
    });
  });

  test('looking at another chat, and the chat drawn again, keep the edit; Cancel ends it', async ({ app }) => {
    await send(app, 'Beta chat');
    await newChat(app);
    await send(app, 'Alpha chat');
    await edit(app);
    await field(app).fill('words of an edit');
    await open(app, 'Beta chat');
    await expect(field(app)).toHaveCount(0);
    await open(app, 'Alpha chat');
    await expect(field(app)).toHaveValue('words of an edit');
    await app.locator('.edit-box .ghost-btn').click();
    await expect(field(app)).toHaveCount(0);
    await expect(app.locator('.msg.assistant').first()).toContainText('Reply #');
    await open(app, 'Beta chat');
    await open(app, 'Alpha chat');
    await expect(field(app)).toHaveCount(0);
  });

  test('deleting a message above it keeps the edit, and it is saved in its own reply', async ({ app }) => {
    app.on('dialog', (d) => d.accept());
    for (const t of ['one', 'two']) await send(app, t);
    await edit(app, 1);
    await field(app).fill('words of an edit');
    await app.locator('.msg.assistant').first().getByRole('button', { name: 'More' }).click();
    await app.click('#mm-delete');
    await expect(app.locator('.msg.assistant')).toHaveCount(1);
    await expect(field(app)).toHaveValue('words of an edit');
    await app.locator('.edit-box .primary-btn').click();
    await expect(app.locator('.msg').nth(2)).toContainText('words of an edit');
  });

  test('another version of the reply is shown without the edit, and going back shows it again', async ({ app }) => {
    await send(app, 'Alpha chat');
    await app.locator('.msg.assistant button[aria-label="Retry"]').first().click();
    await expect(app.locator('.msg.assistant .pager-num')).toHaveText('2/2');
    await idle(app);
    await edit(app);
    await field(app).fill('words of an edit');
    await app.locator('.msg.assistant .pager button').first().click();
    await expect(app.locator('.msg.assistant .pager-num')).toHaveText('1/2');
    await expect(field(app)).toHaveCount(0);
    await app.locator('.msg.assistant .pager button').last().click();
    await expect(app.locator('.msg.assistant .pager-num')).toHaveText('2/2');
    await expect(field(app)).toHaveValue('words of an edit');
  });
});

test.describe('delete-says-what-goes', () => {
  const more = (loc) => loc.getByRole('button', { name: 'More' }).click();
  test('delete and rewind say how many messages an other version keeps', async ({ app }) => {
    for (const t of ['one', 'two']) await send(app, t);
    await app.locator('.msg.user').first().getByRole('button', { name: /edit/i }).click();
    await send(app, 'one, said better'); // the first version keeps its reply, “two” and the reply to that
    await expect(app.locator('.msg.user')).toHaveCount(1);
    await more(app.locator('.msg.user').first());
    await app.click('#mm-rewind');
    await expect(app.locator('#mm-rewind-box')).toContainText('Another version of these messages keeps 3 later messages. They are deleted too.');
    await app.locator('#msg-menu [data-close]').first().click();
    await more(app.locator('.msg.user').first());
    await app.click('#mm-delete');
    await expect(app.locator('#choose-list button').nth(1)).toContainText('Its other version keeps 3 later messages. They are deleted too.');
    await app.locator('#choose-sheet [data-close]').first().click();
    // a message with no such version: the question is as it was
    let asked = '';
    app.once('dialog', (d) => ((asked = d.message()), d.dismiss()));
    await more(app.locator('.msg.assistant').first());
    await app.click('#mm-delete');
    await expect.poll(() => asked).toBe('Delete this message?');
  });
});

test.describe('continue-keeps-yours', () => {
  test.use({ appSettings: { prefs: { autoContinue: false, autoCompact: false, ctxLimitOther: 3000 } } });
  test('Continue sends your message along, also when the cut reply leaves it no room in the window', async ({ app }) => {
    await send(app, 'an earlier question');
    const sse = (text, finish) => ({ status: 200, contentType: 'text/event-stream', body: [{ delta: { content: text } }, { delta: {}, finish_reason: finish }].map((c) => `data: ${JSON.stringify({ choices: [c] })}\n\n`).join('') + 'data: [DONE]\n\n' });
    const words = 'mill river lantern stone road night rain bridge hand door winter letter boat smoke field wind'.split(' ');
    let story = 'A long story.'; // (no repeats: those end a reply)
    for (let i = 7; story.length < 7000; i = (i * 31 + 7) % 9973) story += ` ${words[i % 16]} ${i}`;
    const sent = [];
    await app.route('**/chat/completions', (route) => {
      sent.push(route.request().postDataJSON());
      return route.fulfill(sent.length === 1 ? sse(story, 'length') : sse('The end.', 'stop'));
    });
    await send(app, 'WRITE A LONG STORY');
    await app.locator('.msg-cut button:has-text("Continue")').click();
    await expect(app.locator('.msg.assistant').last()).toContainText('The end.');
    const said = sent[1].messages.filter((m) => m.role !== 'system').map((m) => [m.role, m.content]);
    expect(said.map(([r]) => r)).toEqual(['user', 'assistant']);
    expect(said[0][1]).toBe('WRITE A LONG STORY');
    expect(said[1][1]).toContain('A long story.');
  });
});

test.describe('kept as it was', () => {
  test('words typed in a new chat stay in the box when you open a chat with no draft (decision 110)', async ({ app }) => {
    await send(app, 'Alpha chat');
    await newChat(app);
    await app.fill('#input', 'typed in a new chat');
    await open(app, 'Alpha chat');
    await expect(box(app)).toHaveValue('typed in a new chat');
  });

  test('words typed in a chat that was never saved are in the box after a restart', async ({ app }) => {
    await app.fill('#input', 'typed in a new chat');
    await restart(app);
    await expect(box(app)).toHaveValue('typed in a new chat');
    await expect(app.locator('#unsent-bars')).toHaveCount(0);
  });
});

// Not a reload, which tells the page that it ends: the whole browser is killed, as Android kills an app. What the browser
// engine had not written to the disk by then is lost.
test.describe('killed', () => {
  test.skip(process.platform === 'win32', 'kills by process name');
  let dir, ctx;
  const visit = async (app) => {
    await app.goto('/');
    await ready(app);
    return app;
  };
  /** Only the page dies (its process), the browser goes on: localStorage is as it was at that moment, and no event came. */
  const crash = async (app) => {
    const cdp = await ctx.newCDPSession(app);
    const gone = new Promise((r) => app.once('crash', r));
    cdp.send('Page.crash').catch(() => {});
    await gone;
    const next = await ctx.newPage();
    await app.close().catch(() => {});
    return visit(next);
  };
  const start = async (prefs = {}) => {
    ctx = await chromium.launchPersistentContext(dir, { ...devices['Pixel 7'], baseURL: 'http://localhost:4173' });
    await ctx.addInitScript((seed) => {
      globalThis.__ocmNpmHttp = async () => ({ status: 404, body: '' });
      if (!localStorage.getItem('ocm.settingsInIdb') && !localStorage.getItem('ocm.settings')) localStorage.setItem('ocm.settings', JSON.stringify(seed));
    }, { apiKey: 'good', proxyUrl: MOCK, model: 'glm-5.3', prefs: { learn: false, autoTitle: false, tools: false, userName: 'Alex', ...prefs } });
    return visit(ctx.pages()[0] || (await ctx.newPage()));
  };
  const kill = async () => {
    const gone = new Promise((r) => ctx.once('close', r));
    execFileSync('pkill', ['-9', '-f', `user-data-dir=${dir}`]);
    await gone;
  };
  test.beforeEach(() => (dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wordskept-'))));
  test.afterEach(async () => {
    await ctx?.close().catch(() => {});
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  });

  test('a message queued just before is a draft of its chat, once', async () => {
    let app = await start();
    await send(app, 'Alpha chat');
    await held(app);
    await app.fill('#input', 'question two');
    await app.click('#send-btn');
    await expect(app.locator('body')).toHaveClass(/streaming/);
    for (const t of ['word0', 'word0 word1', 'queued one']) {
      await app.fill('#input', t);
      await app.waitForTimeout(1000); // stored while you type
    }
    await app.click('#send-btn');
    await expect(app.locator('#queue-bar .queue-item')).toHaveCount(1);
    await app.waitForTimeout(500);
    await kill();
    app = await start();
    await expect(box(app)).toHaveValue('');
    await open(app, 'Alpha chat');
    await expect(box(app)).toHaveValue('queued one');
  });

  test('a message sent just before is in the chat, and no draft any more', async () => {
    let app = await start();
    await send(app, 'Alpha chat');
    await app.fill('#input', 'pay the rent');
    await app.waitForTimeout(9000); // long enough for the draft to reach the disk
    await app.click('#send-btn');
    await expect(app.locator('.msg.user')).toHaveCount(2);
    await app.waitForTimeout(500);
    await kill();
    app = await start();
    await expect(app.locator('#unsent-bars')).toHaveCount(0);
    await open(app, 'Alpha chat');
    await expect(app.locator('.msg.user')).toHaveCount(2);
    await expect(box(app)).toHaveValue('');
  });

  test('the page crashes: a queued message comes back once', async () => {
    let app = await start();
    await send(app, 'Alpha chat');
    await held(app);
    await app.fill('#input', 'question two');
    await app.click('#send-btn');
    await expect(app.locator('body')).toHaveClass(/streaming/);
    await app.fill('#input', 'queued one');
    await app.waitForTimeout(1000); // stored while you type
    await app.click('#send-btn');
    await expect(app.locator('#queue-bar .queue-item')).toHaveCount(1);
    app = await crash(app);
    await open(app, 'Alpha chat');
    await expect(box(app)).toHaveValue('queued one');
  });

  test('the page crashes: words an agent already took are no draft any more', async () => {
    let app = await start({ tools: true });
    await app.fill('#input', 'SLOWTOOL write me a file');
    await app.click('#send-btn');
    await expect(app.locator('body')).toHaveClass(/streaming/);
    await app.fill('#input', 'use blue');
    await app.waitForTimeout(900);
    await app.click('#steer-btn');
    await expect(app.locator('.steer-note')).toContainText('use blue');
    await idle(app);
    app = await crash(app);
    await expect(app.locator('#unsent-bars')).toHaveCount(0);
    await open(app, 'SLOWTOOL');
    await expect(box(app)).toHaveValue('');
  });
});
