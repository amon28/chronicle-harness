// Decision 723 (the bug hunt, area 05): MCP servers that do not answer or were changed, keys for a running agent, an install.
import { test, expect, MOCK } from './helpers.js';
import { FakeCC, idle, open, saved, send } from './ccfake.js';

const done = (app) => app.waitForFunction(() => !document.body.classList.contains('streaming'), null, { timeout: 20000 });
const calls = async (app, list) => {
  await app.fill('#input', 'DOCALLS ' + JSON.stringify(list));
  await app.click('#send-btn');
};
const close = (app) => app.evaluate(() => { document.querySelectorAll('.sheet.open [data-close]').forEach((x) => x.click()); document.body.classList.contains('drawer-open') && document.getElementById('scrim').click(); });
/** ✏ on the first server, changed and saved as you would. */
async function edit(app, fields) {
  await app.evaluate(() => document.querySelector('#open-settings').click());
  await app.evaluate(() => document.getElementById('open-mcp').click());
  await app.evaluate(() => document.querySelector('#mcp-list .mcp-item [aria-label="Edit"], #mcp-list .mcp-item [title="Edit"]').click());
  for (const [id, v] of Object.entries(fields)) await app.fill('#' + id, v);
  await app.click('#mcp-add');
  await expect(app.locator('.mcp-status').first()).toContainText('2 tools', { timeout: 15000 });
  await close(app);
}

test.describe('a server you trust', () => {
  test.use({ appSettings: { prefs: { tools: true }, mcpServers: [{ id: 'mcp_t', name: 'pics', url: `${MOCK}/mcp-pics`, enabled: true, trusted: true }] } });
  test('its labels count with a new key, not at another address of the same host', async ({ app }) => {
    await app.route(/mcp-pics\?project=two/, (r) => r.continue({ url: `${MOCK}/mcp-pics` }));
    const trusted = () => app.evaluate(() => new Promise((res) => (indexedDB.open('chronicle').onsuccess = (e) => (e.target.result.transaction('kv').objectStore('kv').get('settings').onsuccess = (x) => res(x.target.result.mcpServers[0].trusted === true)))));
    await edit(app, { 'mcp-token': 'another-key' });
    await expect.poll(trusted).toBe(true);
    await edit(app, { 'mcp-url': `${MOCK}/mcp-pics?project=two` });
    await expect.poll(trusted).toBe(false);
  });
});

test.describe('a server that does not answer', () => {
  test.use({ appSettings: { prefs: { tools: true }, mcpServers: [{ id: 'mcp_h', name: 'hangs', url: 'http://hangs.example.com/mcp', enabled: true }] } });
  test('Stop works while the reply waits for it', async ({ app }) => {
    await app.route('http://hangs.example.com/**', () => {}); // never answered
    await app.fill('#input', 'hello');
    await app.click('#send-btn');
    await expect(app.locator('.msg.assistant').last()).toContainText('connecting to MCP servers', { timeout: 5000 });
    await app.waitForTimeout(500); // (a second tap right after sending is not Stop)
    await app.click('#send-btn');
    await app.waitForFunction(() => !document.body.classList.contains('streaming'), null, { timeout: 4000 });
    await expect(app.locator('.msg.assistant').last()).not.toContainText('connecting to MCP servers');
  });
});

test.describe('“Allow for this chat” for a server’s tool', () => {
  const pics = { id: 'mcp_p', name: 'pics', url: `${MOCK}/mcp-pics`, enabled: true };
  const wipe = [['mcp_pics_wipe', {}]];
  const asks = async (app) => {
    await app.waitForFunction(() => document.querySelector('#ask-sheet.open') || !document.body.classList.contains('streaming'), null, { timeout: 15000 });
    return app.evaluate(() => !!document.querySelector('#ask-sheet.open'));
  };
  test.use({ appSettings: { prefs: { tools: true }, toolPerms: { 'mcp_*': 'ask' }, mcpServers: [pics] } });
  test('is not taken over by another server that gets its name', async ({ app }) => {
    await calls(app, wipe);
    expect(await asks(app)).toBe(true);
    await app.locator('#ask-options button', { hasText: 'Allow for this chat' }).click();
    await done(app);
    await calls(app, wipe);
    expect(await asks(app)).toBe(false); // it was allowed
    await edit(app, { 'mcp-token': 'another-key' });
    await calls(app, wipe);
    expect(await asks(app)).toBe(false); // the same server with a new key
    await expect(app.locator('#grants-btn')).toBeVisible();
    await edit(app, { 'mcp-url': `${MOCK.replace('localhost', '127.0.0.1')}/mcp-pics` }); // another address
    await calls(app, wipe);
    expect(await asks(app)).toBe(true);
    await app.locator('#ask-options button', { hasText: 'Allow for this chat' }).click();
    await done(app);
    expect((await saved(app))[0].allowedTools).toEqual(['mcp_pics_wipe']);
    await calls(app, wipe);
    expect(await asks(app)).toBe(false);
  });
  // ✏ while a reply runs or a question is open
  const elsewhere = `${MOCK.replace('localhost', '127.0.0.1')}/mcp-pics`;
  const move = async (app) => {
    await app.evaluate((url) => {
      document.getElementById('open-mcp').click();
      document.querySelector('#mcp-list .mcp-item [aria-label="Edit"], #mcp-list .mcp-item [title="Edit"]').click();
      document.getElementById('mcp-url').value = url;
      document.getElementById('mcp-add').click();
    }, elsewhere);
    await expect(app.locator('.mcp-status').first()).toContainText('2 tools', { timeout: 15000 });
    await app.evaluate(() => document.querySelector('#mcp-sheet [data-close]').click());
  };
  /** Every tool call that goes out, and where to; the first can be held. */
  const watchCalls = async (app, hold = null) => {
    const sent = [];
    await app.route('**/mcp-pics', async (r) => {
      if (r.request().postDataJSON()?.method === 'tools/call' && sent.push(new URL(r.request().url()).hostname) === 1) await hold;
      await r.continue();
    });
    return sent;
  };
  test('does not count for the address it is given while the reply runs', async ({ app }) => {
    await calls(app, wipe);
    expect(await asks(app)).toBe(true);
    await app.locator('#ask-options button', { hasText: 'Allow for this chat' }).click();
    await done(app);
    let go;
    const sent = await watchCalls(app, new Promise((r) => (go = r)));
    await calls(app, [['mcp_pics_wipe', { n: 1 }], ['mcp_pics_wipe', { n: 2 }]]);
    await expect.poll(() => sent.length).toBe(1);
    await move(app);
    go();
    expect(await asks(app)).toBe(true);
    expect(sent).toEqual(['localhost']);
    await app.locator('#ask-options button', { hasText: 'Allow once' }).click();
    await done(app);
    expect(sent).toEqual(['localhost', '127.0.0.1']);
  });
  test('an answer to “Allow?” is for the address it was asked about', async ({ app }) => {
    const sent = await watchCalls(app);
    await calls(app, wipe);
    expect(await asks(app)).toBe(true);
    await move(app);
    await app.evaluate(() => [...document.querySelectorAll('#ask-options button')].find((b) => /Allow for this chat/.test(b.textContent)).click());
    await done(app);
    expect(sent).toEqual([]);
    await calls(app, wipe);
    expect(await asks(app)).toBe(true); // nor was the new one allowed
  });
});

test.describe('a key changed in Settings while an agent’s chat runs', () => {
  let cc;
  test.beforeEach(() => (cc = new FakeCC(22723)));
  test.afterEach(() => cc.stop());
  test.use({ appSettings: { prefs: { tools: true }, mcpServers: [{ id: 'mcp_p', name: 'pics', url: `${MOCK}/mcp-pics`, headers: 'X-Api-Key: old', enabled: true }] } });
  test('its session is opened again with the new one', async ({ app }) => {
    await open(app, cc);
    await send(app, cc, 'hello');
    const keys = () => cc.calls.filter((c) => c.params?.mcpServers).map((c) => c.params.mcpServers.find((s) => s.name === 'pics')?.headers.find((h) => h.name === 'X-Api-Key')?.value);
    expect(keys().at(-1)).toBe('old');
    await send(app, cc, 'again');
    const n = keys().length;
    await edit(app, { 'mcp-headers': 'X-Api-Key: new' });
    await send(app, cc, 'and now');
    expect(keys().length).toBe(n + 1);
    expect(keys().at(-1)).toBe('new');
    const sids = cc.of('session/prompt').map((c) => c.params.sessionId);
    expect(sids.at(-1)).toBe(sids.at(-2)); // the same session goes on
    await idle(app);
  });
});

test.describe('an install in Linux', () => {
  test('one look that got no answer does not say it stopped', async ({ app }) => {
    await app.addInitScript(() => {
      const g = (globalThis.__cx = { installed: false, polls: 0 });
      globalThis.__ocmShell = {
        status: async () => ({ available: true, installed: true }),
        addListener: async () => ({ remove() {} }),
        kill: async () => {},
        exec: async ({ id, cmd }) => {
          const head = cmd.split('\n')[0];
          if (id !== 'codex') return { output: '', exit: 0 };
          if (head === '# ocm-codex status') return { output: (g.installed ? '@@CODEX 0.179.0\n@@AUTH no\n' : '') + '@@END\n', exit: 0 };
          if (head === '# ocm-codex install') return { output: '@@STARTED\n', exit: 0 };
          if (head === '# ocm-codex poll') {
            g.polls++;
            if (g.polls === 2) return { output: '', exit: null, timedOut: true }; // Linux was busy
            if (g.polls === 3) throw new Error('Linux is busy');
            if (g.polls < 5) return { output: '@@LOG\n== npm install\n\n@@STATE\nrunning\n', exit: 0 };
            g.installed = true;
            return { output: '@@LOG\n@@VERSIONS\ncodex 0.179.0\n@@DONE\n\n@@STATE\nexit 0\n', exit: 0 };
          }
          return { output: '', exit: 0 };
        },
      };
      globalThis.__toasts = [];
    });
    await app.reload();
    await app.waitForSelector('body[data-ready="1"]');
    await app.evaluate(() => new MutationObserver(() => globalThis.__toasts.push(document.getElementById('toast').textContent)).observe(document.getElementById('toast'), { childList: true, characterData: true, subtree: true }));
    await app.click('#menu-btn');
    await app.click('#open-settings');
    await app.evaluate(() => {
      const d = document.getElementById('codex-box');
      d.open = true;
      d.dispatchEvent(new Event('toggle'));
    });
    await expect(app.locator('#codex-status')).toContainText('Not installed yet', { timeout: 10000 });
    await app.evaluate(() => document.getElementById('codex-install').click());
    await expect(app.locator('#codex-status')).toContainText('installed', { timeout: 10000 });
    await expect.poll(() => app.evaluate(() => globalThis.__toasts.join('|')), { timeout: 20000 }).toContain('Codex is installed');
    expect(await app.evaluate(() => globalThis.__toasts.join('|'))).not.toContain('The install stopped');
  });
});
