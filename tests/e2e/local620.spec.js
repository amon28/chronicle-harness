import { test, expect, send, lastRequest, MOCK } from './helpers.js';

// decision 620: phone models for programs in Linux, pages of MCP servers in a chat, a server's prompts and documents

test.describe('the phone’s models for programs in Linux', () => {
  const fakes = () => {
    const subs = {};
    globalThis.__api = { served: [], closed: 0, sent: [] };
    globalThis.__ocmLocalApi = {
      serve: async (o) => (globalThis.__api.served.push(o), { port: o.port }),
      unserve: async () => void globalThis.__api.closed++,
      send: async (o) => void globalThis.__api.sent.push(o),
      addListener: async (n, fn) => ((subs[n] = fn), { remove() {} }),
    };
    globalThis.__asked = (e) => subs.apiRequest(e);
    globalThis.__ocmLlama = { addListener: async () => ({ remove() {} }), chat: async () => {}, cancel: async () => {}, unload: async () => {} };
  };
  const open = async (app) => {
    await app.evaluate(() => document.querySelector('#open-models-2').click()); // (the Local chip needs a downloaded model)
    await app.click('#od-api > summary');
  };
  test('off until switched on; the key is made then, and the switch closes the port', async ({ app }) => {
    await app.addInitScript(fakes);
    await app.reload();
    await app.waitForSelector('body[data-ready="1"]');
    await open(app);
    await expect(app.locator('#od-api-on')).not.toBeChecked();
    await expect(app.locator('#od-api-box')).toBeHidden();
    expect(await app.evaluate(() => globalThis.__api.served.length)).toBe(0);
    await app.check('#od-api-on');
    await expect(app.locator('#od-api-url')).toHaveText('http://127.0.0.1:18434/v1');
    await expect(app.locator('#od-api-status')).toContainText('no text model on this phone yet');
    const [first] = await app.evaluate(() => globalThis.__api.served);
    expect(first.key.length).toBeGreaterThan(20);
    await expect(app.locator('#od-api-key')).not.toContainText(first.key); // hidden until asked for
    await app.click('#od-api-show');
    await expect(app.locator('#od-api-key')).toHaveText(first.key);
    // a program asks: the list, answered as JSON
    await app.evaluate(() => globalThis.__asked({ rid: 'r1', method: 'GET', path: '/v1/models', body: '' }));
    await expect.poll(() => app.evaluate(() => globalThis.__api.sent.filter((x) => x.rid === 'r1').at(-1))).toMatchObject({ status: 200, end: true });
    const before = await app.evaluate(() => globalThis.__api.closed);
    await app.uncheck('#od-api-on');
    await expect.poll(() => app.evaluate(() => globalThis.__api.closed)).toBeGreaterThan(before);
    await expect(app.locator('#od-api-box')).toBeHidden();
  });
});

test.describe('an MCP server with a page', () => {
  test.use({ appSettings: { model: 'kimi-k3', prefs: { tools: true, agentMode: 'auto' }, mcpServers: [{ id: 'mcp_c', name: 'charts', url: `${MOCK}/mcp-app`, enabled: true }] } });
  const page = (app) => app.frameLocator('.mcp-app iframe').frameLocator('iframe');
  const show = async (app) => {
    await send(app, 'DOCALLS [["mcp_charts_chart",{}]]');
    await app.locator('.mcp-app button', { hasText: 'Show its pages' }).click();
    await app.locator('#choose-sheet button', { hasText: 'Show it without internet' }).click();
    await expect(page(app).locator('#n')).toHaveText('n is 7');
  };

  test('nothing is shown before you allow it, and “Not for this server” ends it', async ({ app }) => {
    await send(app, 'DOCALLS [["mcp_charts_chart",{}]]');
    await expect(app.locator('.mcp-app')).toContainText('charts wants to show a page of its own');
    await expect(app.locator('.mcp-app iframe')).toHaveCount(0);
    await app.locator('.mcp-app button', { hasText: 'Not for this server' }).click();
    await expect(app.locator('.mcp-app')).toHaveCount(0);
  });
  test('it shows the result without network, calls its own tool and writes into the message box only', async ({ app }) => {
    await show(app);
    await expect(app.locator('.mcp-app iframe')).toHaveAttribute('sandbox', 'allow-scripts');
    await expect(page(app).locator('#net')).toHaveText('no net');
    await page(app).locator('#call').click();
    await expect(page(app).locator('#n')).toHaveText('n is 8');
    const said = await app.locator('.msg').count();
    await page(app).locator('#say').click();
    await expect(app.locator('#input')).toHaveValue('From the page');
    expect(await app.locator('.msg').count()).toBe(said);
    await page(app).locator('#full').click();
    await expect(app.locator('.mcp-app-in[popover]')).toBeVisible();
    await app.locator('.mcp-app-bar button[aria-label="Leave the full screen"]').click();
    await expect(app.locator('.mcp-app-in[popover]')).toHaveCount(0);
  });
  test.describe('with “Never” for one of its tools', () => {
    test.use({ appSettings: { model: 'kimi-k3', prefs: { tools: true, agentMode: 'auto' }, toolPerms: { mcp_charts_refresh: 'deny' }, mcpServers: [{ id: 'mcp_c', name: 'charts', url: `${MOCK}/mcp-app`, enabled: true }] } });
    test('the page may not call it either', async ({ app }) => {
      await show(app);
      await page(app).locator('#call').click();
      await expect(page(app).locator('#n')).toContainText('no:');
    });
  });
  test('after a restart the chat shows the page again from what was kept, without a new tool call', async ({ app, request }) => {
    await show(app);
    await app.reload();
    await app.waitForSelector('body[data-ready="1"]');
    await app.click('#menu-btn');
    await app.locator('.conv-item').first().click();
    await expect(page(app).locator('#n')).toHaveText('n is 7');
    expect((await lastRequest(request)).messages.filter((m) => m.role === 'tool')).toHaveLength(1);
  });
  test('its ready-made question is filled into the message box', async ({ app }) => {
    await send(app, 'DOCALLS [["mcp_charts_chart",{}]]');
    await app.fill('#input', '/charts');
    await app.locator('#slash-menu', { hasText: 'Review a chart' }).getByText('Review a chart').click();
    await app.fill('#text-input', 'the budget');
    await app.click('#text-ok');
    await expect(app.locator('#input')).toHaveValue('Please review the budget');
  });
  test('its documents are read with one tool', async ({ app, request }) => {
    await send(app, 'DOCALLS [["mcp_charts_chart",{}]]');
    await send(app, 'DOCALLS [["mcp_resource",{"uri":"notes://1"}]]');
    expect(String((await lastRequest(request)).messages.filter((m) => m.role === 'tool').at(-1).content)).toContain('Buy milk');
  });
});
