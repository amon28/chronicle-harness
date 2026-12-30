// Decision 615: the side chat, a program that waits for input, pointing at a page, helpers in a script, skill upkeep,
// attempts side by side, finding a name.
import { test, expect, send, lastRequest, MOCK } from './helpers.js';

const waitIdle = (app) => expect(app.locator('.msg.assistant').last().locator('[aria-label="More"]')).toBeVisible({ timeout: 15000 });

test.describe('the side chat', () => {
  test.use({ appSettings: { prefs: { tools: true } } });

  test('follow-ups, a look at the files, into the message box', async ({ app, request }) => {
    await send(app, 'hello');
    await waitIdle(app);
    await send(app, '/btw SIDELOOK what is here?');
    const panel = app.locator('#btw-panel');
    await expect(panel.locator('.btw-body')).toContainText('SIDE LOOKED (only looks)');
    await expect(panel.locator('.btw-body')).toContainText('not available'); // the write it tried
    await expect(panel.locator('.btw-steps')).toContainText('2 look-ups');
    await panel.locator('.btw-input').fill('and why?');
    await panel.locator('.btw-send').click();
    await expect(panel.locator('.btw-body')).toHaveCount(2);
    await expect(panel.locator('.btw-body').last()).toContainText('and why?');
    const req = await lastRequest(request);
    expect(JSON.stringify(req.messages)).toContain('SIDE LOOKED'); // it knows the answer before
    await expect(app.locator('.msg.user')).toHaveCount(1); // nothing of it is in the chat
    await panel.locator('.chip', { hasText: 'Put into the chat' }).click();
    await expect(app.locator('#attachments .quote-chip')).toHaveCount(2);
    await panel.locator('.btw-close').click();
    await app.locator('#attachments .quote-chip .file-x').first().click();
    await send(app, 'Do that then');
    await waitIdle(app);
    const said = (await lastRequest(request)).messages.filter((m) => m.role === 'user').at(-1).content;
    expect(said).toContain('> [Quoted from our side chat]');
    expect(said).toContain('Do that then');
  });

  test('it stays with its chat, and becomes a chat of its own', async ({ app }) => {
    await send(app, 'hello');
    await waitIdle(app);
    await send(app, '/btw what did you say?');
    const panel = app.locator('#btw-panel');
    await expect(panel.locator('.btw-body')).toContainText('what did you say?');
    await app.click('#menu-btn');
    await app.click('#drawer-new');
    await expect(panel).toBeHidden();
    await app.click('#menu-btn');
    await app.locator('#conv-list .conv-title', { hasText: 'hello' }).first().click();
    await expect(panel).toBeVisible();
    await panel.locator('.chip', { hasText: 'Make it a chat' }).click();
    await expect(panel).toHaveCount(0);
    await expect(app.locator('.msg.user')).toHaveCount(2);
    await expect(app.locator('.msg.user').last()).toContainText('what did you say?');
    await expect(app.locator('.msg.assistant').last()).toContainText('BTW answer');
  });
});

test.describe('pointing at an element of the preview', () => {
  test('tap, comment, twice; both go with the message', async ({ app, request }) => {
    await send(app, 'HTMLPAGE615');
    await waitIdle(app);
    await app.locator('[data-preview]').last().click();
    const page = app.frameLocator('#html-frame');
    await expect(page.locator('button.buy')).toBeVisible();
    await app.click('#html-point');
    await expect(app.locator('#point-hint')).toBeVisible();
    await page.locator('button.buy').click();
    await expect(app.locator('#point-what')).toHaveText('“Buy now”');
    await expect(page.locator('h1')).toHaveText('Shop'); // the page's own click handler did not run
    await app.waitForTimeout(600); // its picture
    await app.fill('#point-text', 'make it bigger');
    await app.click('#point-add');
    await expect(app.locator('#point-form')).toBeHidden();
    await page.locator('h1').click();
    await app.fill('#point-text', 'another title');
    await app.click('#point-add');
    await app.locator('#html-sheet [data-close]').click();
    await expect(app.locator('#attachments .quote-chip')).toHaveCount(2);
    await expect(app.locator('#attachments .quote-chip').first()).toContainText('make it bigger');
    await send(app, 'Please change these');
    await waitIdle(app);
    const said = JSON.stringify((await lastRequest(request)).messages.filter((m) => m.role === 'user').at(-1).content);
    expect(said).toContain('My comment: make it bigger');
    expect(said).toContain('button.buy');
    expect(said).toContain('My comment: another title');
  });
});

test.describe('skill upkeep', () => {
  const skill = { id: 'sk2_t', name: 'meeting-notes', description: 'Notes from meetings.', instructions: 'Write decisions first.', files: {}, enabled: true, createdAt: 1, updatedAt: 1, usedAt: Date.now(), uses: 2 };
  test.use({ appSettings: { prefs: { tools: true }, agentSkills: [skill] } });
  test('what it costs, when it was used, and putting it away', async ({ app, request }) => {
    await app.click('#menu-btn');
    await app.click('#open-settings');
    await app.click('.set-item[data-page="tools"]');
    await app.click('#open-askills');
    const item = app.locator('#askill-list .skill-item', { hasText: 'meeting-notes' });
    await expect(item.locator('.skill-use')).toHaveText(/^~\d+ tokens each time · used 2×, last today$/);
    await item.locator('summary').click();
    await item.locator('.skill-put').click();
    await expect(app.locator('.skill-away > summary')).toContainText('Put away – 1');
    await expect(app.locator('#askill-count')).toContainText('1 put away');
    await app.reload();
    await app.waitForSelector('body[data-ready="1"]'); // a tap on Send before that does nothing (the words stay in the box)
    await send(app, 'hello');
    await waitIdle(app);
    expect(JSON.stringify((await lastRequest(request)).messages)).not.toContain('meeting-notes');
  });
});

test.describe('typing into a running command', () => {
  test.use({ appSettings: { prefs: { tools: true, toolShell: true } } });
  // a stand-in shell with a program that asks two questions, then ends
  const start = async (app) => {
    await app.addInitScript(() => {
      const fns = new Set();
      globalThis.__typed = [];
      let end = null;
      let said = '';
      const out = (id, data) => ((said += data), fns.forEach((f) => f({ id, data })));
      globalThis.__ocmShell = {
        status: async () => ({ available: true, installed: true, abi: 'arm64-v8a' }),
        exec: ({ id, cmd }) => {
          if (!cmd.includes('ask-me')) return Promise.resolve({ output: '', exit: 0 });
          said = '';
          setTimeout(() => out(id, 'Project name? '), 50);
          return new Promise((r) => (end = r));
        },
        input: async ({ id, data }) => {
          globalThis.__typed.push(data);
          if (globalThis.__typed.length === 1) return out(id, data + 'Password: ');
          out(id, '\nmade it\n');
          end({ output: said, exit: 0 });
        },
        kill: async () => {},
        addListener: async (name, fn) => (name === 'out' && fns.add(fn), { remove: () => fns.delete(fn) }),
      };
    });
    await app.reload();
    await app.waitForSelector('body[data-ready="1"]');
  };

  test('you answer it yourself, a password unseen; the assistant is only told that you did', async ({ app }) => {
    await start(app);
    await send(app, 'DOCALLS [["shell",{"command":"ask-me"}]]');
    const chip = app.locator('#jobs-bar .job-chip');
    await expect(chip).toContainText('answer', { timeout: 15000 });
    await chip.locator('.job-open').click();
    const panel = app.locator('#job-panel');
    await expect(panel.locator('.job-out')).toContainText('Project name?');
    await panel.locator('.btw-input').fill('demo');
    await panel.locator('.btw-row button').click();
    await expect(panel.locator('.job-out')).toContainText('Password:');
    await expect(panel.locator('.btw-input')).toHaveAttribute('type', 'password');
    await panel.locator('.btw-input').fill('hush');
    await panel.locator('.btw-row button').click();
    await expect(panel).toHaveCount(0); // it ended
    expect(await app.evaluate(() => globalThis.__typed)).toEqual(['demo\n', 'hush\n']);
    await expect(app.locator('#messages')).not.toContainText('hush');
  });

  test('what the assistant types is judged like a command', async ({ app }) => {
    await start(app);
    await send(app, 'DOCALLS [["shell",{"command":"ask-me"}]]');
    const chip = app.locator('#jobs-bar .job-chip');
    await expect(chip).toBeVisible({ timeout: 15000 });
    const id = await chip.getAttribute('data-job');
    await app.waitForFunction(() => !document.body.classList.contains('streaming'), null, { timeout: 30000 });
    await app.fill('#input', `DOCALLS [["shell_job",{"action":"send","job_id":"${id}","text":"rm -rf /phone/Pictures"}]]`); // (send() waits for the reply, and that waits for you)
    await app.click('#send-btn');
    await expect(app.locator('#ask-question')).toContainText('Type this into the running');
    await app.locator('#ask-options button', { hasText: 'Not now' }).click();
    await app.waitForFunction(() => !document.body.classList.contains('streaming'), null, { timeout: 30000 });
    expect(await app.evaluate(() => globalThis.__typed)).toEqual([]);
  });
});

test.describe('/best', () => {
  test.use({ appSettings: { prefs: { tools: true } } });
  test('in a new chat: it is saved, and the attempts are there after a restart (decision 617)', async ({ app }) => {
    await app.fill('#input', '/best 2 DOCALLS [["write_file",{"path":"made.txt","content":"new"}]]');
    await app.click('#send-btn');
    await app.locator('#choose-list button', { hasText: '2 attempts' }).click();
    const bar = app.locator('#tries-bar');
    await expect(bar.locator('.chip', { hasText: '✓ done' })).toHaveCount(2, { timeout: 30000 });
    await app.reload();
    await app.waitForSelector('body[data-ready="1"]');
    await app.click('#menu-btn');
    await app.locator('#conv-list .conv-title', { hasText: 'DOCALLS' }).filter({ hasNotText: 'Try ' }).click();
    await expect(bar.locator('.chip', { hasText: '✓ done' })).toHaveCount(2);
    await bar.locator('.chip', { hasText: 'Compare' }).click();
    await expect(app.locator('.try-card')).toHaveCount(2);
  });

  test('two attempts in copies, compared, one taken', async ({ app }) => {
    await send(app, 'hello');
    await waitIdle(app);
    await send(app, '/best 2 DOCALLS [["write_file",{"path":"made.txt","content":"new"}],["memory",{"action":"add","text":"x"}]]');
    await expect(app.locator('#choose-hint')).toContainText('one after the other');
    await app.locator('#choose-list button', { hasText: '2 attempts' }).click();
    const bar = app.locator('#tries-bar');
    await expect(bar.locator('.chip', { hasText: '✓ done' })).toHaveCount(2, { timeout: 30000 });
    await expect(app.locator('.msg.user')).toHaveCount(1); // this chat is as it was
    await bar.locator('.chip', { hasText: 'Compare' }).click();
    await expect(app.locator('.try-card')).toHaveCount(2);
    await expect(app.locator('.try-card').first()).toContainText('1 file changed');
    await expect(app.locator('.try-card').first()).toContainText('several attempts'); // the memory it may not write
    await app.locator('.try-take').first().click();
    await app.locator('#choose-list button', { hasText: 'Delete the 2 copies' }).click();
    await expect(bar).toHaveCount(0);
    await expect(app.locator('.msg.user').last()).toContainText('DOCALLS');
    await expect(app.locator('.msg.user').last()).not.toContainText('attempt 1 of 2');
    await expect(app.locator('#messages .changes-card')).toContainText('made.txt');
    await app.click('#menu-btn');
    await expect(app.locator('#conv-list .conv-title', { hasText: 'Try ' })).toHaveCount(0);
  });
});
