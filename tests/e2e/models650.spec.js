// Decision 650 (the audit of every feature): models, providers, usage and context. Each of these failed before it.
import { test, expect, send, MOCK } from './helpers.js';

const requests = async (request) => (await (await request.get(MOCK + '/__requests')).json()).filter((r) => r.messages);
const sse = (...events) => events.map((e) => `data: ${typeof e === 'string' ? e : JSON.stringify(e)}\n\n`).join('');
const say = (text, finish = 'stop', usage = null) => sse({ choices: [{ delta: { content: text } }] }, { choices: [{ delta: {}, finish_reason: finish }] }, ...(usage ? [{ choices: [], usage }] : []), '[DONE]');
const reply = (body) => ({ status: 200, headers: { 'access-control-allow-origin': '*', 'content-type': 'text/event-stream' }, body });
/** Answers chat requests from here: fn(body, request) → SSE text. → the bodies seen. */
async function answer(page, fn) {
  const seen = [];
  await page.route('**/chat/completions', async (route) => {
    const req = route.request();
    if (req.method() !== 'POST') return route.continue();
    const body = JSON.parse(req.postData());
    seen.push({ url: req.url(), body });
    await route.fulfill(reply(fn(body, req)));
  });
  return seen;
}

test.describe('a chat on a model on the phone', () => {
  test.use({ appSettings: { model: 'local:gemma-4-e2b', ondevice: { installed: { 'gemma-4-e2b': { at: 1 } } } } });

  test('compacting it sends nothing to a server', async ({ app, request }) => {
    await app.addInitScript(() => {
      const subs = [];
      const emit = (name, e) => subs.filter((s) => s.name === name).forEach((s) => s.fn(e));
      globalThis.__ocmLocalLlm = {
        addListener: async (name, fn) => (subs.push({ name, fn }), { remove() {} }),
        chat: async (o) => setTimeout(() => (emit('token', { id: o.id, text: 'Noted.' }), emit('done', { id: o.id, text: 'Noted.', backend: 'cpu' })), 30),
        cancel: async () => {},
        unload: async () => {},
      };
    });
    await app.reload();
    await app.waitForSelector('body[data-ready="1"]');
    await send(app, 'PRIVATEWORDS my test results came back');
    for (const t of ['two', 'three', 'four', 'five']) await send(app, t);
    expect(await requests(request)).toHaveLength(0); // so far everything stayed on the phone
    await app.fill('#input', '/compact');
    await app.click('#send-btn');
    await app.waitForTimeout(2500);
    const out = (await requests(request)).filter((r) => JSON.stringify(r.messages).includes('PRIVATEWORDS'));
    expect(out.map((r) => r.model)).toEqual([]);
  });
});

test.describe('memory learning in a chat on a model on the phone', () => {
  test.use({ appSettings: { model: 'local:gemma-4-e2b', ondevice: { installed: { 'gemma-4-e2b': { at: 1 } } }, prefs: { learn: true, learnEvery: 1 } } });

  test('sends nothing to a server', async ({ app, request }) => {
    await app.addInitScript(() => {
      const subs = [];
      const emit = (name, e) => subs.filter((s) => s.name === name).forEach((s) => s.fn(e));
      globalThis.__ocmLocalLlm = {
        addListener: async (name, fn) => (subs.push({ name, fn }), { remove() {} }),
        chat: async (o) => setTimeout(() => (emit('token', { id: o.id, text: 'Noted.' }), emit('done', { id: o.id, text: 'Noted.', backend: 'cpu' })), 30),
        cancel: async () => {},
        unload: async () => {},
      };
    });
    await app.reload();
    await app.waitForSelector('body[data-ready="1"]');
    await send(app, 'PRIVATEWORDS my sister is called Mara, remember that');
    await app.waitForTimeout(5000);
    expect((await requests(request)).filter((r) => JSON.stringify(r.messages).includes('PRIVATEWORDS')).map((r) => r.model)).toEqual([]);
  });
});

test.describe('Test connection under the OpenCode Go key', () => {
  test.use({ appSettings: { apiKey: 'wrong-go-key', model: 'pvaudit:local-pc', providers: [{ id: 'pvaudit', name: 'My PC', baseUrl: `${MOCK}/v1`, apiKey: 'x', auth: 'bearer', enabled: true, models: 'local-pc', context: 32768, tools: false }] } });

  test('tests that key, not the model that happens to be selected', async ({ app }) => {
    const seen = await answer(app, () => say('ok'));
    await app.evaluate(() => document.querySelector('#open-settings').click());
    await app.evaluate(() => {
      document.querySelector('[data-page="account"].set-item')?.click();
      document.querySelector('#ocg-box').open = true;
    });
    await app.locator('#test-conn').click();
    await expect(app.locator('#settings-status')).toContainText(/✓|✗/);
    // the request that decides "Connected" must carry the key in the box above the button
    expect(seen.at(-1).url).not.toContain(`${MOCK}/v1/chat/completions`);
  });
});

test.describe('the limit for one reply', () => {
  test.use({ appSettings: { prefs: { tools: true, agentMode: 'auto', runLimitM: 1 } } });
  const huge = { prompt_tokens: 2_000_000, completion_tokens: 10 };

  test('also holds for a goal that answers in words only', async ({ app }) => {
    const seen = await answer(app, () => say('Thinking about it.', 'stop', huge));
    await app.fill('#input', '/goal tidy the notes');
    await app.click('#send-btn');
    await expect(app.locator('.msg.assistant').last()).toBeVisible();
    await app.waitForTimeout(3000);
    // the first request already passed 1M tokens: one more to say where things stand is all it may take
    expect(seen.length).toBeLessThanOrEqual(2);
  });

  test('also holds for the automatic continue of a cut reply', async ({ app }) => {
    const seen = await answer(app, () => say('A long story that', 'length', huge));
    await send(app, 'tell me a story');
    await app.waitForTimeout(2000);
    expect(seen.length).toBe(1);
  });
});

test.describe('an endpoint that repeats the key in its error', () => {
  const KEY = 'proxykey-9f8e7d6c5b4a3210';
  test.use({ appSettings: { model: 'pvaudit:local-pc', providers: [{ id: 'pvaudit', name: 'My proxy', baseUrl: `${MOCK}/v1`, apiKey: KEY, auth: 'bearer', enabled: true, models: 'local-pc', context: 32768, tools: false }] } });

  test('the key is not kept in the chat or the error log', async ({ app }) => {
    await app.route('**/chat/completions', (route) => route.fulfill({ status: 401, headers: { 'access-control-allow-origin': '*' }, contentType: 'application/json', body: JSON.stringify({ error: { message: `Invalid proxy server token passed. Received API Key = ${KEY}` } }) }));
    await send(app, 'hello');
    await expect(app.locator('.msg.assistant').last()).toContainText('401');
    await app.waitForTimeout(500);
    const chats = await app.evaluate(() => new Promise((ok) => (globalThis.__ocmChatsReq().onsuccess = (e) => ok(JSON.stringify(e.target.result)))));
    const log = await app.evaluate(() => localStorage.getItem('ocm.errlog') || '');
    expect.soft(log).toContain('401');
    expect.soft(log).not.toContain(KEY);
    expect.soft(chats).not.toContain(KEY);
    await expect.soft(app.locator('.msg.assistant').last()).not.toContainText(KEY);
  });
});

test.describe('compaction that is cut off', () => {
  test.use({ appSettings: { prefs: { compactStyle: 'summary', compactStyleV: 1 } } });

  test('half a summary does not replace the earlier messages', async ({ app }) => {
    const seen = await answer(app, (body) => (/-compact|summar/i.test(body.messages[0].content) ? sse({ choices: [{ delta: { content: 'The user wants' } }] }) : say('Fine.')));
    for (const t of ['SECRETDATE the party is on 3 May', 'two', 'three', 'four', 'five']) await send(app, t);
    await app.fill('#input', '/compact');
    await app.click('#send-btn');
    await app.waitForTimeout(2000);
    await send(app, 'when is the party?');
    const last = JSON.stringify(seen.at(-1).body.messages);
    expect(last).toContain('SECRETDATE');
  });
});

test.describe('the endpoint form', () => {
  test.use({ appSettings: { providers: [{ id: 'pvaaaaaa', name: 'Slow one', baseUrl: `${MOCK}/slow/v1`, enabled: false, models: 'a', context: 32768 }, { id: 'pvbbbbbb', name: 'Other one', baseUrl: `${MOCK}/v1`, enabled: false, models: 'b', context: 32768 }] } });

  test('a late Test result is not written on another endpoint', async ({ app }) => {
    await app.route('**/slow/v1/**', async (route) => {
      await new Promise((r) => setTimeout(r, 1500));
      await route.fulfill(route.request().method() === 'POST' ? reply(say('from the slow one')) : { status: 200, headers: { 'access-control-allow-origin': '*' }, contentType: 'application/json', body: '{"data":[]}' });
    });
    await app.evaluate(() => document.querySelector('#open-providers').click());
    const edit = (name) => app.locator('#prov-list .mcp-item', { hasText: name }).locator('button').click();
    await edit('Slow one');
    await app.click('#pv-test');
    await app.click('#pv-back');
    await edit('Other one');
    await app.waitForTimeout(4500);
    await expect(app.locator('#pv-status')).not.toContainText('slow one');
  });
});

test.describe('another phone', () => {
  test('“Forget it” while it connects stays forgotten', async ({ app }) => {
    await app.addInitScript(() => {
      const net = { connected: true, transport: 'wifi', ipv4: ['192.168.1.30/24'], gateway: '192.168.1.1', dns: ['192.168.1.1'], ssid: 'Home' };
      globalThis.__ocmLanNet = async () => net;
      let n = 0;
      globalThis.__ocmLanEngine = {
        addListener: async () => ({ remove() {} }),
        unserve: async () => {},
        info: () => new Promise((ok) => setTimeout(() => ok({ models: [{ id: 'sd-anythingv5', name: 'Anything V5' }] }), n++ ? 1200 : 10)),
      };
    });
    await app.reload();
    await app.waitForSelector('body[data-ready="1"]');
    await app.evaluate(() => document.querySelector('#od-lan-use').click());
    const connect = async () => {
      await app.fill('#odl-host', '192.168.1.40');
      await app.fill('#odl-code', 'ABCD-EFGH-JK');
      await app.click('#odl-go');
    };
    await connect();
    await expect(app.locator('#odl-msg')).toContainText('Connected');
    await connect();
    await app.click('#odl-forget');
    await app.waitForTimeout(2000);
    await expect(app.locator('#odl-saved')).toBeHidden();
  });
});

test('a limit typed as 0,5 is a half, not 5', async ({ app }) => {
  await app.click('#menu-btn');
  await app.click('#open-settings');
  await app.evaluate(() => document.querySelector('#open-usage').click());
  const f = app.locator('#uh-run-usd');
  await f.fill('0,5');
  await f.blur();
  await expect(f).toHaveValue('0.5');
});

test.describe('the OpenCode Go key box', () => {
  test('a key shown with “Show” is hidden again the next time Settings opens', async ({ app }) => {
    const open = () => app.evaluate(() => document.querySelector('#open-settings').click());
    await open();
    await app.evaluate(() => document.querySelector('#toggle-key').click());
    await app.evaluate(() => document.querySelector('#settings-sheet [data-close]').click());
    await open();
    await expect(app.locator('#api-key')).toHaveAttribute('type', 'password');
  });
});
