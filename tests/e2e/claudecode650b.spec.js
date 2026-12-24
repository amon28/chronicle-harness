import { test, expect } from './helpers.js';
import { FakeCC, idle, last, open, pickCc, send, type } from './ccfake.js';

// Decision 650 (the audit, area 04): ways to break Claude Code chats that held.
let cc;
let port = 22130;
test.beforeEach(() => (cc = new FakeCC(port++)));
test.afterEach(() => cc.stop());
const ask = (sid, id, title) => cc.emit({ jsonrpc: '2.0', id, method: 'session/request_permission', params: { sessionId: sid, toolCall: { toolCallId: 't' + id, title }, options: [{ optionId: 'allow', name: 'Allow', kind: 'allow_once' }, { optionId: 'reject', name: 'Reject', kind: 'reject_once' }] } });
const newChat = (app) => app.evaluate(() => (document.querySelector('#menu-btn').click(), document.querySelector('#new-btn, #drawer-new')?.click()));
const openChat = (app, name) => app.evaluate((n) => (document.querySelector('#menu-btn').click(), [...document.querySelectorAll('.conv-item')].find((x) => x.textContent.includes(n)).querySelector('.conv-title').click()), name);

test('a message sent while Claude Code goes on by itself goes out after it, in the same session', async ({ app }) => {
  await open(app, cc);
  await send(app, cc, 'first question');
  await app.waitForTimeout(3000);
  const sid = 's' + [...cc.sessions.keys()].at(-1).slice(1);
  cc.say(sid, 'I went on by myself.');
  await expect(last(app)).toContainText('went on by itself');
  await type(app, 'second question');
  await app.waitForTimeout(500);
  cc.say(sid, ' More of it.');
  await app.waitForTimeout(500);
  // its turn ends: the usage after a turn
  cc.update(sid, { sessionUpdate: 'usage_update', used: 30000, size: 1000000 });
  await expect.poll(() => cc.prompts.length, { timeout: 20000 }).toBe(2);
  await idle(app);
  await app.waitForTimeout(500);
  expect(cc.prompts.at(-1)).not.toContain('first question');
});

test('Linux stopped in a reply, the app stays open: the next message goes on in the session', async ({ app }) => {
  await open(app, cc);
  await send(app, cc, 'first question');
  cc.onPrompt = async (sid) => {
    cc.say(sid, 'half of a long answer');
    await new Promise((r) => setTimeout(r, 60000));
  };
  await type(app, 'second question');
  await expect(last(app)).toContainText('half of a long');
  await app.waitForTimeout(500);
  cc.restart();
  cc.onPrompt = null;
  await idle(app);
  await send(app, cc, 'third question');
  expect(cc.prompts.at(-1)).not.toContain('first question');
});

test('the model changed while a reply is written: the same session, the new model from the next message', async ({ app }) => {
  await open(app, cc);
  await send(app, cc, 'first question');
  cc.onPrompt = async (sid) => {
    cc.say(sid, 'half ');
    await new Promise((r) => setTimeout(r, 4000));
    cc.say(sid, 'whole');
  };
  await type(app, 'second question');
  await expect(last(app)).toContainText('half');
  await pickCc(app, 1);
  await idle(app);
  cc.onPrompt = null;
  await send(app, cc, 'third question');
  expect(cc.prompts.at(-1)).not.toContain('first question');
});

test('an edited message swiped back to its first wording: the story goes on from there', async ({ app }) => {
  await open(app, cc);
  await send(app, cc, 'first question');
  await send(app, cc, 'second question');
  await app.locator('.msg.user').last().locator('button[aria-label="Edit"]').click();
  await send(app, cc, 'second question in other words');
  await app.locator('.msg.user').last().locator('.pager-btn').first().click();
  await app.waitForTimeout(300);
  await send(app, cc, 'third question');
  expect(cc.prompts.at(-1)).not.toContain('Earlier in this chat');
});

test('two chats ask at once: each answer goes to its own question', async ({ app }) => {
  await open(app, cc);
  let n = 900;
  cc.onPrompt = async (sid, text) => {
    cc.say(sid, 'asking ');
    const id = n++;
    ask(sid, id, 'do ' + text.split('\n').at(-1));
    for (;;) {
      const r = cc.replies.find((x) => x.id === id);
      if (r) return cc.say(sid, 'got ' + JSON.stringify(r.result.outcome)), 'end_turn';
      await new Promise((x) => setTimeout(x, 100));
    }
  };
  await type(app, 'alpha');
  await expect(app.locator('#ask-sheet')).toHaveClass(/open/);
  await expect(app.locator('#ask-question')).toContainText('do alpha');
  await newChat(app);
  await expect(app.locator('#ask-sheet')).not.toHaveClass(/open/);
  await type(app, 'beta');
  await expect(app.locator('#ask-question')).toContainText('do beta');
  await app.click('#ask-options .menu-item:has-text("Reject")');
  await expect(last(app)).toContainText('reject');
  await openChat(app, 'alpha');
  await expect(app.locator('#ask-sheet')).toHaveClass(/open/);
  await expect(app.locator('#ask-question')).toContainText('do alpha');
  await app.click('#ask-options .menu-item:has-text("Allow")');
  await expect(last(app)).toContainText('allow');
});
