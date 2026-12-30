import { test, expect, MOCK } from './helpers.js';
import { FakeCC, idle, last, open, reopen, saved, type } from './ccfake.js';

// The app killed in the middle of a Claude Code reply: every step done so far is still there when it is opened again,
// and the step nobody saw the end of says so – not "not run", and not "running" for ever.
const PORT = 23810;
let cc;
test.beforeEach(() => (cc = new FakeCC(PORT)));
test.afterEach(() => cc.stop());
test.use({ appSettings: { prefs: { tools: true } } });

const step = (sid, id, title, status, more = {}) => cc.update(sid, { sessionUpdate: 'tool_call', toolCallId: id, title, kind: 'execute', status, ...more });
const ended = (sid, id, text) => cc.update(sid, { sessionUpdate: 'tool_call_update', toolCallId: id, status: 'completed', content: [{ type: 'content', content: { type: 'text', text } }] });
/** Two steps that end (when the test says so), then a push that never does. */
const working = () => {
  let go;
  const now = new Promise((r) => (go = r));
  cc.onPrompt = async (sid, text) => {
    if (!text.includes('ship it')) return void cc.say(sid, 'All right.');
    cc.say(sid, 'I test it first.');
    await now;
    step(sid, 't1', 'npm test', 'pending');
    ended(sid, 't1', '12 passed');
    step(sid, 't2', 'git commit -m done', 'pending');
    ended(sid, 't2', '1 file changed');
    step(sid, 't3', 'git push', 'pending');
    return new Promise(() => {});
  };
  return go;
};
/** Android kills the app: no event tells the page. */
const kill = async (app) => {
  await app.evaluate(() => window.addEventListener('visibilitychange', (e) => e.stopImmediatePropagation(), true));
  await reopen(app);
  cc.restart(); // its Linux went with it
};
const msgOf = async (app) => (await saved(app))[0].messages.at(-1);
const upToThePush = async (app) => {
  const go = working();
  await open(app, cc);
  await type(app, 'ship it');
  await expect(last(app)).toContainText('I test it first.', { timeout: 20000 });
  await app.waitForTimeout(500); // the chat was saved as it was sent
  go();
  await expect(last(app).locator('.tool-card', { hasText: 'git push' }).locator('.tool-status')).toHaveText('waiting…');
  await app.waitForTimeout(700);
};
const looksCut = async (app) => {
  const m = last(app);
  await expect(m.locator('.msg-cut')).toContainText('The app was closed');
  await expect(m.locator('.msg-cut')).toContainText('Not known whether this was done');
  await expect(m.locator('.msg-cut')).toContainText('git push');
  await expect(m.locator('.msg-cut')).not.toContainText('npm test');
  await expect(m.locator('.tool-status.spin')).toHaveCount(0);
};

test('killed just after some steps: they are all there, and Continue goes on', async ({ app }) => {
  await upToThePush(app);
  await kill(app);
  await expect(last(app).locator('.tool-group > summary')).toContainText('3 steps');
  await looksCut(app);
  expect((await msgOf(app)).acpParts.filter((p) => p.t === 'tool').map((p) => [p.title, p.status, p.output])).toEqual([['npm test', 'completed', '12 passed'], ['git commit -m done', 'completed', '1 file changed'], ['git push', 'unknown', undefined]]);
  cc.onPrompt = async (sid) => {
    ended(sid, 't3', 'pushed after all');
    cc.say(sid, ' It is on the server.');
  };
  await last(app).locator('.msg-cut button', { hasText: 'Continue' }).click();
  await expect(last(app)).toContainText('It is on the server.', { timeout: 20000 });
  await idle(app);
  await expect(last(app).locator('.msg-cut')).toHaveCount(0);
  await expect.poll(async () => (await msgOf(app)).acpParts.find((p) => p.id === 't3').status).toBe('completed');
  await expect(app.locator('.msg.assistant')).toHaveCount(1);
});

test('killed later: the open step says that its end is not known, to you and to the next model', async ({ app, request }) => {
  await upToThePush(app);
  await app.waitForTimeout(9500); // the save every 8 seconds came too
  await expect(last(app).locator('.tool-card .tool-status.spin')).toHaveCount(1); // still going on: not ended by a save
  await kill(app);
  await looksCut(app);
  await app.click('#model-btn');
  await app.click('#model-list .model-item:not(.cc-model) >> nth=0');
  await app.fill('#input', 'did it go through?');
  await app.click('#send-btn');
  await idle(app);
  const asked = (await (await request.get(MOCK + '/__requests')).json()).filter((r) => r.messages).map((r) => JSON.stringify(r.messages)).filter((t) => t.includes('did it go through?')).at(-1);
  expect(asked).toContain('git push (outcome unknown)');
  expect(asked).not.toContain('npm test (outcome');
});
