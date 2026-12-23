import { test, expect, send, lastRequest, closeSheets, MOCK } from './helpers.js';

// decision 612: models, prices and MCP – samplers against repeats, the kind of API of an own endpoint, split GGUF
// models, an MCP server's own question, and lorebook entries by meaning
const put = async (app, conv) => {
  await app.evaluate(
    (cv) =>
      new Promise((resolve) => {
        const q = indexedDB.open('chronicle');
        q.onsuccess = () => {
          const t = q.result.transaction('conversations', 'readwrite');
          t.objectStore('conversations').put(cv);
          t.oncomplete = resolve;
        };
      }),
    conv,
  );
  await app.reload();
  await app.waitForSelector('body[data-ready="1"]');
  await app.evaluate(() => document.querySelector('.mode-tab[data-mode="rp"]')?.click());
  await app.click('#menu-btn');
  await app.click(`.conv-item:has-text("${conv.title}")`);
};
const rpChat = (more = {}) => ({
  id: 'm612', title: 'The mill road', createdAt: 1, updatedAt: Date.now(), personaId: 'roleplay',
  messages: [{ role: 'user', content: 'We set out.', at: 1 }, { role: 'assistant', content: 'The road is long.', personaId: 'roleplay', at: 2 }], ...more,
});

test('the samplers against repeats are in a roleplay chat, folded, and not in an assistant chat', async ({ app }) => {
  await app.click('#persona-name-btn');
  await app.click('#chat-samplers > summary');
  await expect(app.locator('#chat-samplers details.sampler-rp')).toBeHidden();
  await closeSheets(app);
  await put(app, rpChat());
  await app.click('#persona-name-btn');
  await app.click('#chat-samplers > summary');
  const fold = app.locator('#chat-samplers details.sampler-rp');
  await expect(fold).toBeVisible();
  await expect(app.locator('#cs-dry_multiplier')).toBeHidden(); // folded
  await fold.locator('summary').click();
  await expect(app.locator('#cs-dry_multiplier')).toHaveValue(''); // off
});

test.describe('the kind of API of an own endpoint', () => {
  const pv = { id: 'pvL', kind: 'openai', name: 'My PC', baseUrl: MOCK + '/localpc/v1', apiKey: 'good', auth: 'bearer', via: 'native', models: '', context: 32768, tools: true, vision: false, enabled: true };
  test.use({ appSettings: { providers: [pv] } });
  test('Auto unless picked, and the choice is kept', async ({ app }) => {
    const open = async () => {
      await app.evaluate(() => document.getElementById('open-providers').click());
      await app.locator('#prov-list .mcp-item', { hasText: 'My PC' }).getByLabel('Edit').click();
      await app.evaluate(() => document.getElementById('pv-api').closest('details')?.setAttribute('open', ''));
    };
    await open();
    await expect(app.locator('#pv-api')).toHaveValue('');
    await app.selectOption('#pv-api', 'chat');
    await app.click('#pv-save');
    await open();
    await expect(app.locator('#pv-api')).toHaveValue('chat');
  });
});

test('a GGUF model in parts is one line, with the size of all of them', async ({ app }) => {
  const cors = { 'access-control-allow-origin': '*' };
  const part = (n) => ({ rfilename: `Big-Q4_0-0000${n}-of-00002.gguf`, lfs: { sha256: String(n).repeat(64), size: 1000000000 } });
  await app.route('https://huggingface.co/api/models?**', (r) => r.fulfill({ json: [{ id: 'acme/Big-GGUF', downloads: 12 }], headers: cors }));
  await app.route('https://huggingface.co/api/models/acme/Big-GGUF?blobs=true', (r) => r.fulfill({ headers: cors, json: { sha: 'e'.repeat(40), cardData: {}, gguf: { architecture: 'llama' }, siblings: [part(1), part(2)] } }));
  await app.addInitScript(() => {
    const GB = 1024 ** 3;
    globalThis.__got = [];
    globalThis.__ocmModelStore = {
      device: async () => ({ totalMem: 15 * GB, availMem: 9 * GB, abi: 'arm64-v8a', soc: 'SM8750', freeBytes: 40 * GB }),
      addListener: async () => ({ remove() {} }),
      download: async (o) => void globalThis.__got.push(o),
      cancel: async () => {},
      remove: async () => {},
      list: async () => ({ models: [] }),
    };
    globalThis.__ocmLlama = { addListener: async () => ({ remove() {} }), chat: async () => {}, cancel: async () => {}, unload: async () => {} };
  });
  await app.reload();
  await app.waitForSelector('body[data-ready="1"]');
  await app.click('#model-btn');
  await app.click('#model-filters .filter-chip.local');
  await app.click('#model-local-manage');
  await app.fill('#od-hf-q', 'big');
  await app.press('#od-hf-q', 'Enter');
  await app.locator('.od-hf-repo', { hasText: 'acme/Big-GGUF' }).click();
  await expect(app.locator('.od-hf-file')).toHaveCount(1);
  await expect(app.locator('.od-hf-file')).toContainText('in 2 parts');
  await app.locator('.od-hf-file button').click();
  await expect.poll(() => app.evaluate(() => JSON.stringify(globalThis.__got))).toContain('Big-Q4_0-00001-of-00002.gguf');
});

test.describe('an MCP server that asks', () => {
  test.use({ appSettings: { model: 'kimi-k3', prefs: { tools: true, agentMode: 'auto' }, mcpServers: [{ id: 'mcp_a', name: 'trips', url: `${MOCK}/mcp-ask`, enabled: true, trusted: true }] } });
  const start = async (app, tool) => {
    await app.fill('#input', `DOCALLS [["mcp_trips_${tool}",{}]]`);
    await app.click('#send-btn');
    await expect(app.locator('#ask-sheet')).toHaveClass(/open/, { timeout: 20000 });
  };
  const result = async (app, request) => {
    await app.waitForFunction(() => !document.body.classList.contains('streaming'), null, { timeout: 20000 });
    return String((await lastRequest(request)).messages.find((m) => m.role === 'tool').content);
  };
  test('its form names the server, checks what you typed and never fills in a key', async ({ app, request }) => {
    await start(app, 'book');
    await expect(app.locator('#ask-title')).toHaveText('trips asks');
    await expect(app.locator('#ask-from')).toContainText('From the MCP server “trips”');
    await expect(app.locator('#ask-question')).toHaveText('Where to? <b>now</b>'); // its words are only text
    await expect(app.locator('#ask-f-city')).toHaveValue('Oslo');
    await expect(app.locator('#ask-f-api_key')).toHaveValue('');
    await expect(app.locator('#ask-f-api_key')).toHaveAttribute('type', 'password');
    await expect(app.locator('#ask-form')).toContainText('looks like a question for a password or key');
    await app.click('#ask-send');
    await expect(app.locator('.ask-field', { hasText: 'Nights' })).toContainText('This one is needed');
    await app.fill('#ask-f-nights', '3');
    await app.click('#ask-send');
    const r = await result(app, request);
    expect(r).toContain('GOT {"action":"accept","content":{"city":"Oslo","nights":3}}');
    expect(r).toContain('trips asked the user');
  });
  test('Decline tells the server no', async ({ app, request }) => {
    await start(app, 'book');
    await app.click('#ask-skip');
    expect(await result(app, request)).toContain('GOT {"action":"decline"}');
  });
  test('a page is shown in full with its site marked, and not opened by itself', async ({ app, request }) => {
    await app.evaluate(() => {
      globalThis.__opened = [];
      window.open = (u) => void globalThis.__opened.push(u);
    });
    await start(app, 'pay');
    await expect(app.locator('.ask-link')).toHaveText('https://pay.example.test/trip?id=7');
    await expect(app.locator('.ask-link b')).toHaveText('pay.example.test');
    await expect(app.locator('.ask-link a')).toHaveCount(0);
    await app.click('#ask-later');
    expect(await result(app, request)).toContain('GOT {"action":"cancel"}');
    expect(await app.evaluate(() => globalThis.__opened)).toEqual([]);
  });
});

test.describe('lorebook entries by meaning', () => {
  const lorebooks = [{ id: 'lb', name: 'World', byMeaning: true, entries: [{ id: 'e1', name: 'Aldric', keys: ['Aldric'], content: 'Aldric is the king and wears a tin crown.', enabled: true }, { id: 'e2', name: 'Soup', keys: ['soup'], content: 'Pasta soup is served on Mondays.', enabled: true }] }];
  test.use({ appSettings: { prefs: { smartMemory: true, storyMemory: false, learn: false }, lorebooks } });
  test('strict, normal or loose; how alike each entry is, in the editor and in the context sheet', async ({ app }) => {
    await app.addInitScript(() => {
      const TOPICS = [['king', 'ruler', 'throne'], ['pasta', 'soup']];
      globalThis.__ocmEmbedder = async (texts) => texts.map((t) => TOPICS.map((ws) => (ws.some((w) => t.toLowerCase().includes(w)) ? 1 : 0)).concat([0.05]));
    });
    await put(app, rpChat({ lorebookIds: ['lb'] }));
    await send(app, 'Who sits on the throne here?');
    await app.click('#ctx-btn');
    await expect(app.locator('#ctx-rows')).toContainText(/Found by meaning: Aldric \(\d+ % alike\)/);
    await closeSheets(app);
    await app.evaluate(() => document.getElementById('open-lorebooks').click());
    await app.locator('#lb-list .persona-item', { hasText: 'World' }).click();
    await expect(app.locator('#lb-nearness')).toHaveValue('');
    await app.click('#lb-near-check');
    await expect(app.locator('#lb-near-list li').first()).toHaveText(/^✓ Aldric: \d+ % alike – would be added$/);
    await app.selectOption('#lb-nearness', 'strict');
    await app.click('#lb-save');
    await app.locator('#lb-list .persona-item', { hasText: 'World' }).click();
    await expect(app.locator('#lb-nearness')).toHaveValue('strict');
  });
});
