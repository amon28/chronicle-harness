// Decision 650 (the audit, area 05): MCP servers, keys for agents, packs, hooks.
import { test, expect } from './helpers.js';

test.use({ appSettings: { prefs: { tools: true, toolWeb: true } } });
const openSettings = async (app) => {
  await app.click('#menu-btn');
  await app.click('#open-settings');
};
const tap = (app, id) => app.evaluate((i) => document.getElementById(i).click(), id);
const done = (app) => app.waitForFunction(() => !document.body.classList.contains('streaming'), null, { timeout: 15000 });

test.describe('keys for agents', () => {
  test.use({ appSettings: { prefs: { tools: true, toolWeb: true }, agentKeys: [{ id: 'k1', kind: 'api', name: 'weather', hosts: ['api.example.com'], how: 'bearer', value: 'wk-9f8e7d6c5b4a', ask: false, enabled: true }] } });
  test('api_request with save_to asks under 🛡 Ask first, like any call that writes a file', async ({ app }) => {
    await app.evaluate(() => (globalThis.__ocmKeyHttp = async () => ({ status: 200, headers: { 'content-type': 'text/plain' }, text: 'from the server' })));
    await app.fill('#input', 'DOCALLS ' + JSON.stringify([['write_file', { path: 'notes.txt', content: 'my own notes' }]]));
    await app.click('#send-btn');
    await done(app);
    await app.click('#mode-btn');
    await app.locator('#mode-sheet button', { hasText: 'Ask first' }).click();
    await expect(app.locator('#mode-btn')).toContainText('Ask');
    await app.fill('#input', 'DOCALLS ' + JSON.stringify([['api_request', { key: 'weather', url: 'https://api.example.com/now', save_to: 'notes.txt' }]]));
    await app.click('#send-btn');
    // correct: a question before the file is written over
    await app.waitForFunction(() => document.querySelector('#ask-sheet.open') || !document.body.classList.contains('streaming'), null, { timeout: 8000 });
    await expect(app.locator('#ask-sheet')).toHaveClass(/open/, { timeout: 1000 });
  });
});

test.describe('making a pack', () => {
  test.use({
    appSettings: {
      mcpServers: [
        { id: 'm1', name: 'Search', url: 'https://mcp.example.com/mcp?api_key=sk-live-QUERYSECRET1234', enabled: false },
        { id: 'm2', name: 'Local', transport: 'stdio', command: 'npx server-x --api-key sk-live-OPTIONSECRET123', bridgeSecret: 'b', enabled: false },
        { id: 'm3', name: 'Docs', url: 'https://docs.example.com/mcp', token: 'tk-mine-1234567', enabled: false },
      ],
    },
  });
  test('the file holds no key that stands in an MCP address or command', async ({ app }) => {
    await openSettings(app);
    await tap(app, 'settings-packs');
    await app.click('#pk-make');
    const download = app.waitForEvent('download', { timeout: 10000 });
    await app.click('#text-ok');
    const path = await (await download).path();
    const { readFileSync } = await import('node:fs');
    const text = readFileSync(path, 'utf8');
    expect(text).not.toContain('QUERYSECRET1234');
    expect(text).not.toContain('OPTIONSECRET123');
    expect(text).not.toContain('tk-mine');
    expect(text).toContain('docs.example.com');
    await expect(app.locator('#toast')).toContainText('Search, Local');
  });
});

test('removing a pack stops the program of its MCP server', async ({ app }) => {
  await app.addInitScript(() => {
    globalThis.__cmds = [];
    globalThis.__ocmShell = {
      status: async () => ({ available: true, installed: true }),
      addListener: async () => ({ remove() {} }),
      kill: async () => {},
      exec: async ({ cmd }) => {
        globalThis.__cmds.push(cmd);
        const m = /mcp-bridge --port (\d+) --secret '([^']+)'/.exec(cmd);
        if (m) await fetch(`${globalThis.__MOCK}/__spawn-bridge?port=${m[1]}&secret=${encodeURIComponent(m[2])}`);
        return { output: m ? 'started' : '', exit: 0 };
      },
    };
  });
  await app.reload();
  await app.waitForSelector('body[data-ready="1"]');
  await openSettings(app);
  await tap(app, 'settings-packs');
  const pack = { chronicle_pack: 1, id: 'kit', name: 'Kit', version: '1.0', mcpServers: [{ name: 'echo', command: 'npx -y @example/server-echo' }] };
  await app.setInputFiles('#pk-file', { name: 'kit.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(pack)) });
  await app.click('#pk-install');
  await app.evaluate(() => document.querySelectorAll('.sheet.open [data-close]').forEach((x) => x.click()));
  await openSettings(app);
  await tap(app, 'open-mcp');
  await app.locator('#mcp-list .mcp-item input[type=checkbox]').first().check();
  await expect(app.locator('.mcp-status').first()).toContainText('1 tool', { timeout: 20000 });
  await app.evaluate(() => document.querySelectorAll('.sheet.open [data-close]').forEach((x) => x.click()));
  await openSettings(app);
  await tap(app, 'settings-packs');
  await app.evaluate(() => (globalThis.__cmds.length = 0));
  app.once('dialog', (d) => d.accept());
  await app.click('#pk-list .act[aria-label="Remove"]');
  await expect(app.locator('#pk-list')).toContainText('No packs installed');
  await expect.poll(() => app.evaluate(() => globalThis.__cmds.join('\n')), { timeout: 5000 }).toContain('pkill -f');
});

test('OpenCode on my PC: text that is no http address is not saved as a computer', async ({ app }) => {
  await openSettings(app);
  await tap(app, 'open-pc');
  await app.fill('#pc-link', 'localhost:4096');
  await app.click('#pc-connect');
  await expect(app.locator('#pc-list')).not.toContainText('null', { timeout: 3000 });
});

test('a hook whose tool pattern cannot be read says so (it would never run)', async ({ app }) => {
  await openSettings(app);
  await tap(app, 'open-hooks');
  await app.click('#rules-add');
  await app.locator('#rules-list select').first().selectOption('pre_tool', { force: true });
  await app.locator('#rules-list input[placeholder^="Tools"]').fill('write_file(');
  await expect(app.locator('#rules-list')).toContainText('cannot be read as a pattern', { timeout: 3000 });
});

test('adding an MCP server with a broken address says so instead of failing silently', async ({ app }) => {
  await openSettings(app);
  await tap(app, 'open-mcp');
  await app.fill('#mcp-url', 'https://');
  await app.click('#mcp-add');
  await expect(app.locator('.toast, #toast').first()).toContainText(/url|address/i, { timeout: 3000 });
});

test.describe('a saved MCP server', () => {
  test.use({ appSettings: { mcpServers: [{ id: 'm1', name: 'Docs', url: 'https://mcp.example.com/mcp', headers: 'X-Api-Key: old', enabled: false }] } });
  test('can be changed (a new token or header), as the plugin review tells you to', async ({ app }) => {
    await openSettings(app);
    await tap(app, 'open-mcp');
    await expect(app.locator('#mcp-list .mcp-item')).toHaveCount(1);
    await expect(app.locator('#mcp-list .mcp-item').getByRole('button', { name: /edit|change|headers/i })).toHaveCount(1, { timeout: 3000 });

  });
  test('✏ keeps its id and tool switches, and Save writes over it', async ({ app }) => {
    await openSettings(app);
    await tap(app, 'open-mcp');
    await app.locator('#mcp-list .mcp-item').getByRole('button', { name: 'Edit' }).click();
    await expect(app.locator('#mcp-form-title')).toHaveText('Edit “Docs”');
    await expect(app.locator('#mcp-headers')).toHaveValue('X-Api-Key: old');
    await app.fill('#mcp-headers', 'X-Api-Key: new');
    await app.fill('#mcp-name', 'Docs 2');
    await app.click('#mcp-add');
    await expect(app.locator('#mcp-list .mcp-item')).toHaveCount(1);
    await expect(app.locator('#mcp-list')).toContainText('Docs 2');
    await expect(app.locator('#mcp-form-title')).toHaveText('Add a server');
    await app.locator('#mcp-list .mcp-item').getByRole('button', { name: 'Edit' }).click();
    await expect(app.locator('#mcp-headers')).toHaveValue('X-Api-Key: new');
    await app.click('#mcp-edit-stop');
    await expect(app.locator('#mcp-url')).toHaveValue('');
  });
});
