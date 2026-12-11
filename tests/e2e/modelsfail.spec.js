import { test, expect, MOCK, send, lastRequest } from './helpers.js';

// OpenCode's model list did not come while another provider's did (decision 193): its models stay, nobody is switched
test.use({
  appSettings: {
    model: 'deepseek-v4.1-flash',
    providers: [{ id: 'pvT', kind: 'anthropic', name: 'Anthropic (Claude)', baseUrl: MOCK + '/anthropic', apiKey: 'sk-ant-good', via: 'native', models: 'claude-opus-5-5', context: 1000000, tools: true, vision: true, enabled: true }],
  },
});

test("OpenCode's list failing at a start does not drop its models or switch the chosen one", async ({ app }) => {
  await expect(app.locator('#model-name')).toHaveText('DeepSeek V4.1 Flash');
  // the next start: OpenCode's models endpoint does not answer, the other provider does
  let asked = 0;
  await app.route((u) => u.pathname === '/v1/models', (r) => (asked++, r.fulfill({ status: 503, body: 'down' })));
  await app.route('https://opencode.ai/**', (r) => r.abort());
  const toasts = [];
  app.on('console', () => {});
  await app.reload();
  await app.waitForSelector('body[data-ready="1"]');
  await app.evaluate(() => {
    const t = document.querySelector('#toast');
    new MutationObserver(() => (globalThis.__toasts ||= []).push(t.textContent)).observe(t, { childList: true, characterData: true, subtree: true });
  });
  await expect.poll(() => asked).toBeGreaterThan(0);
  await app.waitForTimeout(800);
  await expect(app.locator('#model-name')).toHaveText('DeepSeek V4.1 Flash'); // not switched
  toasts.push(...(await app.evaluate(() => globalThis.__toasts || [])));
  expect(toasts.join('\n')).not.toMatch(/no longer available/);
  await app.click('#model-btn');
  await expect(app.locator('#model-list .model-item', { hasText: 'Grok 4.7' })).toHaveCount(1); // OpenCode's models stay listed
  await expect(app.locator('#model-list .model-item', { hasText: 'Claude Opus 5.5' })).toHaveCount(1); // with the other provider's
});

test("a custom provider that does not answer at a start keeps its models and the chosen one (decision 193)", async ({ app }) => {
  await app.evaluate(() => {});
  await app.click('#model-btn');
  await app.locator('#model-list .model-item', { hasText: 'Claude Opus 5.5' }).click();
  await expect(app.locator('#model-name')).toHaveText('Claude Opus 5.5');
  // the next start: the provider is down, OpenCode answers
  // (a 400 is not retried by the SDK: the answer comes at once, as it does on a slow CI machine after its retries)
  let failedAsks = 0;
  await app.route((u) => u.pathname.startsWith('/anthropic/v1/models'), (r) => (failedAsks++, r.fulfill({ status: 400, contentType: 'application/json', body: '{"type":"error","error":{"type":"invalid_request_error","message":"down"}}' })));
  await app.reload();
  await app.waitForSelector('body[data-ready="1"]');
  await expect.poll(() => failedAsks, { timeout: 15000 }).toBeGreaterThan(0);
  await app.waitForTimeout(1500);
  await expect(app.locator('#model-name')).toHaveText('Claude Opus 5.5');
  await app.click('#model-btn');
  await expect(app.locator('#model-list .model-item', { hasText: 'Claude Opus 5.5' })).toHaveCount(1);
  await expect(app.locator('#model-list .model-item', { hasText: 'Grok 4.7' })).toHaveCount(1);
});

// The owner's screenshot (decision 420): an endpoint on their PC with no model names typed in, its list not answered at a
// start, and the next message went to OpenCode Go – "HTTP 400 – Model pvd9d002:local-pc isn't included in OpenCode Go".
test.describe('an endpoint whose model list does not answer', () => {
  const PC = 'http://pc.test:8002/v1';
  test.use({
    appSettings: {
      model: 'pvpc01:local-pc',
      providers: [{ id: 'pvpc01', name: 'local-pc', baseUrl: PC, apiKey: '', auth: 'bearer', via: 'browser', models: 'qwen3', context: 32768, tools: true, enabled: true }], // a typed-in name other than the listed one
    },
  });

  test('still gets the message, not OpenCode', async ({ app, request }) => {
    let up = true;
    let listAsked = 0;
    const chats = [];
    const cors = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': '*', 'Access-Control-Allow-Methods': 'GET, POST, OPTIONS' };
    await app.route(PC + '/**', async (r) => {
      const req = r.request();
      if (req.method() === 'OPTIONS') return r.fulfill({ status: 204, headers: cors });
      if (req.url().endsWith('/models')) {
        listAsked++;
        return up ? r.fulfill({ status: 200, headers: cors, contentType: 'application/json', body: '{"data":[{"id":"local-pc"}]}' }) : r.abort('connectionrefused');
      }
      chats.push(JSON.parse(req.postData() || '{}').model);
      return r.fulfill({ status: 200, headers: { ...cors, 'Content-Type': 'text/event-stream' }, body: 'data: {"choices":[{"delta":{"content":"Hello from the PC."},"finish_reason":"stop"}]}\n\ndata: [DONE]\n\n' });
    });
    await app.reload();
    await app.waitForSelector('body[data-ready="1"]');
    await expect(app.locator('#model-name')).toHaveText('local-pc');
    // the next start: the PC does not answer the list (asleep, slow) – it is back by the time the message is sent
    up = false;
    listAsked = 0;
    await app.reload();
    await app.waitForSelector('body[data-ready="1"]');
    await expect.poll(() => listAsked, { timeout: 15000 }).toBeGreaterThan(0);
    await app.waitForTimeout(800);
    await expect(app.locator('#model-name')).toHaveText('local-pc');
    await request.post(MOCK + '/__reset');
    await send(app, 'create a simple cafe landing page.');
    await expect(app.locator('.msg.assistant').last()).toContainText('Hello from the PC.');
    expect(chats).toEqual(['local-pc']);
    expect(await lastRequest(request)).toBeUndefined(); // nothing went to OpenCode
  });
});
