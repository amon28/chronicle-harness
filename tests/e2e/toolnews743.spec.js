// Decision 743: Claude Code keeps a tool's description as its session first loaded it (a new process, a copy of the session and
// loading it again change nothing), so a tool that changed – here a second computer, else an update of the app – is told
// once, with the next message of the chat, when the chat had used it.
import { test, expect } from './helpers.js';
import { FakeCC, idle, open, reopen, saved, send } from './ccfake.js';

let cc;
let port = 23700;
test.beforeEach(() => (cc = new FakeCC(port++)));
test.afterEach(() => cc.stop());
const pc = (id, name, enabled) => ({ id, name, url: 'http://127.0.0.1:21999', secret: 'sec-' + id, enabled });
test.use({ appSettings: { prefs: { tools: true }, pcFiles: [pc('p1', 'Desk', true), pc('p2', 'Laptop', false)] } });
const laptop = (app) =>
  app.evaluate(async () => {
    document.querySelector('#pcf-box').open = true;
    await new Promise((r) => setTimeout(r, 300));
    [...document.querySelectorAll('#pcf-box .conn-item')].find((x) => x.textContent.includes('Laptop')).querySelector('[title^="Turn on"]').click();
  });
const NEWS = /tools changed since this session began/;

test('a tool the chat used is told once when it changed: same session, nothing else', async ({ app }) => {
  await open(app, cc);
  cc.onPrompt = async (sid) => {
    // one it only loaded, and one it called
    cc.update(sid, { sessionUpdate: 'tool_call', toolCallId: 't1', title: 'ToolSearch', kind: 'other', status: 'pending' });
    cc.update(sid, { sessionUpdate: 'tool_call_update', toolCallId: 't1', status: 'completed', rawOutput: [{ type: 'tool_reference', tool_name: 'mcp__chronicle__pc_edit' }] });
    await cc.tool(sid, 'pc_list');
    cc.say(sid, 'done');
  };
  await send(app, cc, 'look at my computer');
  cc.onPrompt = null;
  await send(app, cc, 'and then');
  expect(cc.prompts.join('')).not.toMatch(NEWS);
  await laptop(app);
  await send(app, cc, 'now this');
  const p = cc.prompts.at(-1);
  expect(p).toMatch(NEWS);
  expect(p).toContain('pc_list: ');
  expect(p).toContain('pc_edit: ');
  expect(p).toContain('"enum":["Desk","Laptop"]');
  expect(p).not.toContain('pc_read: '); // not loaded in this chat
  expect(p).not.toMatch(/sec-p|21999/); // no secret, no address
  expect(p.trim().endsWith('now this')).toBe(true);
  await send(app, cc, 'once more');
  expect(cc.prompts.at(-1)).not.toMatch(NEWS);
  // one it loads only now comes as it is now: that is no news
  cc.onPrompt = async (sid) => {
    cc.update(sid, { sessionUpdate: 'tool_call', toolCallId: 't2', title: 'ToolSearch', kind: 'other', status: 'pending' });
    cc.update(sid, { sessionUpdate: 'tool_call_update', toolCallId: 't2', status: 'completed', rawOutput: [{ type: 'tool_reference', tool_name: 'mcp__chronicle__pc_read' }] });
    cc.say(sid, 'done');
  };
  await send(app, cc, 'read it');
  cc.onPrompt = null;
  await send(app, cc, 'and the last');
  expect(cc.prompts.at(-1)).not.toMatch(NEWS);
  const m = (await saved(app))[0].messages;
  expect(JSON.stringify(m)).not.toMatch(NEWS); // it is not in the chat you read
  expect(cc.of('session/fork').length).toBe(0);
  expect(new Set(cc.of('session/prompt').filter((x) => x.params.prompt[0].text !== '/usage').map((x) => x.params.sessionId)).size).toBe(1);
});
test('told after the app was closed and Claude Code started again, and Retry tells it again', async ({ app }) => {
  await open(app, cc);
  cc.onPrompt = async (sid) => (await cc.tool(sid, 'pc_list'), cc.say(sid, 'done'));
  await send(app, cc, 'look at my computer');
  cc.onPrompt = null;
  await laptop(app);
  await app.waitForTimeout(500);
  cc.restart();
  await reopen(app);
  await send(app, cc, 'now this');
  expect(cc.prompts.at(-1)).toMatch(NEWS);
  await app.locator('.msg.assistant').last().getByRole('button', { name: 'Retry' }).click();
  await expect.poll(() => cc.of('session/fork').length, { timeout: 15000 }).toBe(1);
  await idle(app);
  expect(cc.prompts.at(-1)).toMatch(NEWS);
  await send(app, cc, 'once more');
  expect(cc.prompts.at(-1)).not.toMatch(NEWS);
});
test('/compact makes it load them anew: nothing is told after it', async ({ app }) => {
  await open(app, cc);
  cc.onPrompt = async (sid) => (await cc.tool(sid, 'pc_list'), cc.say(sid, 'done'));
  await send(app, cc, 'look at my computer');
  cc.onPrompt = null;
  await laptop(app);
  await send(app, cc, '/compact');
  expect(cc.prompts.at(-1)).toBe('/compact');
  await send(app, cc, 'now this');
  expect(cc.prompts.at(-1)).not.toMatch(NEWS);
});
// ---- review of 743: the session is copied from before the message that told it ----
const usesList = async (sid) => (await cc.tool(sid, 'pc_list'), cc.say(sid, 'done'));
const edit = async (app, n, text) => {
  await app.locator('.msg.user').nth(n).locator('button[aria-label="Edit"]').click();
  await app.fill('#input', text);
  const was = cc.prompts.length;
  await app.click('#send-btn');
  await expect.poll(() => cc.prompts.length, { timeout: 20000 }).toBeGreaterThan(was);
  await idle(app);
};
test('an earlier message edited, from before the one that told it: told again', async ({ app }) => {
  app.on('dialog', (d) => d.accept());
  await open(app, cc);
  cc.onPrompt = usesList;
  await send(app, cc, 'look at my computer');
  cc.onPrompt = null;
  await send(app, cc, 'second');
  await laptop(app);
  await send(app, cc, 'third');
  expect(cc.prompts.at(-1)).toMatch(NEWS);
  await edit(app, 1, 'second, in other words');
  expect(cc.of('session/fork').length).toBe(1);
  expect(cc.prompts.at(-1)).toMatch(NEWS);
  await send(app, cc, 'fourth');
  expect(cc.prompts.at(-1)).not.toMatch(NEWS);
  await edit(app, 2, 'fourth, in other words'); // the message that told it is still in the copy
  expect(cc.of('session/fork').length).toBe(2);
  expect(cc.prompts.at(-1)).not.toMatch(NEWS);
});
test('swiped back to the version of a reply from before it was told: told with the next message', async ({ app }) => {
  await open(app, cc);
  cc.onPrompt = usesList;
  await send(app, cc, 'look at my computer');
  cc.onPrompt = null;
  await send(app, cc, 'second');
  await laptop(app);
  await app.locator('.msg.assistant').last().getByRole('button', { name: 'Retry' }).click();
  await expect.poll(() => cc.prompts.length, { timeout: 20000 }).toBe(3);
  await idle(app);
  expect(cc.prompts.at(-1)).toMatch(NEWS);
  await app.locator('.msg.assistant').last().locator('.pager-btn').first().click();
  await app.waitForTimeout(400);
  await send(app, cc, 'third');
  expect(cc.prompts.at(-1)).toMatch(NEWS);
});
test('/compact stopped before it was done: still told', async ({ app }) => {
  await open(app, cc);
  cc.onPrompt = usesList;
  await send(app, cc, 'look at my computer');
  await laptop(app);
  cc.onPrompt = (sid, text, { gone }) => gone;
  await app.fill('#input', '/compact');
  await app.click('#send-btn');
  await expect.poll(() => cc.prompts.at(-1), { timeout: 20000 }).toBe('/compact');
  await app.waitForTimeout(500);
  await app.evaluate(() => document.querySelector('#send-btn').click()); // Stop
  await idle(app);
  cc.onPrompt = null;
  await send(app, cc, 'now this');
  expect(cc.prompts.at(-1)).toMatch(NEWS);
});
const sessions = () => new Set(cc.of('session/prompt').filter((x) => x.params.prompt[0].text !== '/usage').map((x) => x.params.sessionId)).size;
test('a message that waited in the queue tells it; a check that finds nothing tells it once, and leaves nothing of it in the chat', async ({ app }) => {
  await open(app, cc);
  cc.onPrompt = usesList;
  await send(app, cc, 'look at my computer');
  let go;
  cc.onPrompt = async (sid) => (await new Promise((r) => (go = r)), cc.say(sid, 'done'));
  await app.fill('#input', 'second');
  await app.click('#send-btn');
  await expect.poll(() => !!go, { timeout: 15000 }).toBe(true);
  await app.fill('#input', 'waits');
  await app.click('#send-btn');
  await laptop(app);
  cc.onPrompt = null;
  go();
  await expect.poll(() => cc.prompts.length, { timeout: 15000 }).toBe(3);
  await idle(app);
  expect(cc.prompts[1]).not.toMatch(NEWS);
  expect(cc.prompts[2]).toMatch(NEWS);
  expect(cc.prompts[2].trim().endsWith('waits')).toBe(true);
  // back to one computer, and the next one to go is a check
  await app.evaluate(() => [...document.querySelectorAll('#pcf-box .conn-item')].find((x) => x.textContent.includes('Laptop')).querySelector('[title^="Pause"]').click());
  await app.waitForTimeout(800);
  await app.evaluate(
    () =>
      new Promise((res) => {
        const r = indexedDB.open('chronicle');
        r.onsuccess = () => {
          const tx = r.result.transaction('conversations', 'readwrite');
          const o = tx.objectStore('conversations');
          o.getAll().onsuccess = (e) => o.put({ ...e.target.result.find((x) => x.acp), schedules: [{ id: 'st_q1', prompt: 'QUIETCHECK the lamp', next: Date.now() + 3600000, every: 60, quiet: true, created: Date.now() }] });
          tx.oncomplete = res;
        };
      }),
  );
  await reopen(app);
  cc.onPrompt = async (sid) => (cc.say(sid, 'NOTHING_NEW'), 'end_turn');
  await app.click('#sched-btn');
  await app.click('#sched-list button:has-text("Run now")');
  await expect.poll(() => cc.prompts.length, { timeout: 15000 }).toBe(4);
  await idle(app);
  expect(cc.prompts[3]).toMatch(NEWS);
  await app.click('#sched-sheet [data-close]');
  await expect(app.locator('.msg.user')).toHaveCount(3);
  cc.onPrompt = null;
  await app.waitForTimeout(500);
  await send(app, cc, 'after the check');
  expect(cc.prompts.at(-1)).not.toMatch(NEWS);
  expect(sessions()).toBe(1);
  expect(JSON.stringify((await saved(app))[0].messages)).not.toMatch(NEWS);
});
test.describe('a roleplay', () => {
  test.use({ appSettings: { prefs: { tools: true, toolsRp: true }, pcFiles: [pc('p1', 'Desk', true), pc('p2', 'Laptop', false)] } });
  test('told once between its context and your words, and nothing of it when it used no tool', async ({ app }) => {
    await app.evaluate(
      () =>
        new Promise((res) => {
          const q = indexedDB.open('chronicle');
          q.onsuccess = () => {
            const t = q.result.transaction('conversations', 'readwrite');
            t.objectStore('conversations').put({ id: 'rp1', title: 'Library', createdAt: 1, updatedAt: Date.now(), personaId: 'roleplay', messages: [{ role: 'user', content: '*comes in*', at: 1 }, { role: 'assistant', content: '*looks up*', at: 2 }] });
            t.oncomplete = res;
          };
        }),
    );
    await open(app, cc, { rp: true });
    await send(app, cc, '*sits down*');
    await laptop(app);
    await send(app, cc, '*waits*');
    expect(cc.prompts.at(-1)).not.toMatch(NEWS);
    cc.onPrompt = usesList;
    await send(app, cc, '*looks for a file*');
    cc.onPrompt = null;
    await send(app, cc, '*reads*'); // the session began with one computer
    expect(cc.prompts.at(-1)).toMatch(NEWS);
    expect(cc.prompts.at(-1).indexOf('*reads*')).toBeGreaterThan(cc.prompts.at(-1).indexOf('"parameters"'));
    await send(app, cc, '*closes it*');
    expect(cc.prompts.at(-1)).not.toMatch(NEWS);
    expect(sessions()).toBe(1);
  });
});
