// Decision 709: what is the user's own is not deleted with one tap and no question. Cancel keeps all of it.
import { test, expect } from './helpers.js';

const T = Date.now();
const mem = (id, text, more = {}) => ({ id, text, scope: 'global', source: 'manual', createdAt: 1, updatedAt: T, ...more });
test.use({
  appSettings: {
    prefs: { tools: true, toolWeb: false, toolPython: false },
    mcpServers: [
      { id: 'm1', name: 'Docs', url: 'https://docs.example.com/mcp', token: 'tk-1', enabled: false },
      { id: 'm2', name: 'Mail', url: 'https://mail.example.com/mcp', oauth: { access: 'a', refresh: 'r' }, enabled: false },
    ],
    pcServers: [{ id: 's1', name: 'Desk', url: 'http://192.168.1.9:4096' }],
    pcFiles: [{ id: 'p1', name: 'Laptop', url: 'http://127.0.0.1:21999', secret: 'sec-1', enabled: false }],
    acpAgents: [{ id: 'acp_1', name: 'Claude on my PC', url: 'http://127.0.0.1:21998', secret: 'sec-2' }],
    automation: [{ name: 'Tasker', token: 'tok123', package: 'net.dinglisch.android.taskerm' }],
    snippets: [{ id: 'sn1', cmd: 'mine', title: 'My own', text: 'A long text of mine' }],
    memories: [mem('a', 'Owns a corgi named Biscuit'), mem('b', 'Lives in Cebu')],
    regexScripts: [{ id: 'r1', name: 'No dashes', find: '—', replace: '-', enabled: true }],
    hooks: [{ id: 'h1', name: 'Tests', event: 'stop', command: 'npm test', enabled: true }],
    decks: [{ id: 'd1', name: 'Capitals', updatedAt: 1, cards: [{ q: 'Capital of France?', a: 'Paris' }, { q: 'Capital of Italy?', a: 'Rome' }] }],
  },
});

/** The settings as stored. */
const kept = (app) =>
  app.evaluate(
    () =>
      new Promise((res) => {
        const q = indexedDB.open('chronicle');
        q.onsuccess = () => (q.result.transaction('kv').objectStore('kv').get('settings').onsuccess = (e) => res(e.target.result || JSON.parse(localStorage.getItem('ocm.settings'))));
      }),
  );
const tap = (app, id) => app.evaluate((i) => document.getElementById(i).click(), id);
const openCard = (app, id) =>
  app.evaluate((i) => {
    const d = document.getElementById(i);
    d.open = true;
    d.dispatchEvent(new Event('toggle'));
  }, id);
const page = async (app, name) => {
  await app.click('#menu-btn');
  await app.click('#open-settings');
  await app.click(`.set-item[data-page="${name}"]`);
};
/** Tap del: a question that says `says`; Cancel keeps it; then Delete takes it. now(): how many there are, as stored */
async function asks(app, del, says, now, yes) {
  const before = await now();
  await del().click();
  const ask = app.locator('#choose-sheet');
  await expect(ask).toHaveClass(/open/, { timeout: 2500 });
  await expect(ask).toContainText(says);
  await ask.getByRole('button', { name: 'Cancel' }).click();
  await expect(ask).not.toHaveClass(/open/);
  await app.waitForTimeout(300);
  expect(await now()).toEqual(before);
  await del().click();
  await ask.getByRole('button', { name: yes, exact: true }).click();
  await expect.poll(async () => (await now()).length).toBe(before.length - 1);
}

test('an MCP server: asked, kept with its token by Cancel, gone with it by Remove', async ({ app }) => {
  await page(app, 'connect');
  await tap(app, 'open-mcp');
  await asks(app, () => app.locator('#mcp-list .mcp-item', { hasText: 'Docs' }).getByRole('button', { name: 'Remove' }), 'Docs', async () => (await kept(app)).mcpServers, 'Remove');
  expect((await kept(app)).mcpServers).toEqual([expect.objectContaining({ id: 'm2', oauth: { access: 'a', refresh: 'r' } })]);
  expect(JSON.stringify(await kept(app))).not.toContain('tk-1');
  await expect(app.locator('#mcp-list .mcp-item')).toHaveCount(1);
});

test('an OpenCode computer', async ({ app }) => {
  await page(app, 'connect');
  await tap(app, 'open-pc');
  await asks(app, () => app.locator('#pc-list').getByRole('button', { name: 'Remove' }), 'Desk', async () => (await kept(app)).pcServers, 'Remove');
});

test('a paired PC', async ({ app }) => {
  await page(app, 'connect');
  await openCard(app, 'pcf-box');
  await asks(app, () => app.locator('#pcf-box .conn-item', { hasText: 'Laptop' }).getByRole('button', { name: 'Remove' }), 'Laptop', async () => (await kept(app)).pcFiles, 'Remove');
  expect(JSON.stringify(await kept(app))).not.toContain('sec-1');
});

test('a PC agent', async ({ app }) => {
  await page(app, 'connect');
  await openCard(app, 'acp-box');
  await asks(app, () => app.locator('#acp-list .conn-item', { hasText: 'Claude on my PC' }).getByRole('button', { name: 'Remove' }), 'Claude on my PC', async () => (await kept(app)).acpAgents, 'Remove');
  expect(JSON.stringify(await kept(app))).not.toContain('sec-2');
});

test('an app that may run prompts', async ({ app }) => {
  await page(app, 'connect');
  await openCard(app, 'auto-box');
  await asks(app, () => app.locator('#auto-list').getByRole('button', { name: 'Revoke' }), 'Tasker', async () => (await kept(app)).automation, 'Revoke');
});

test('a snippet', async ({ app }) => {
  await tap(app, 'settings-snippets');
  const del = () => app.locator('#snip-delete');
  await app.locator('#snip-list .persona-item', { hasText: 'My own' }).click();
  await asks(app, del, '/mine', async () => (await kept(app)).snippets.filter((s) => s.id === 'sn1'), 'Delete');
});

test('one memory, in the list and in This chat', async ({ app }) => {
  await tap(app, 'open-memory');
  const all = async () => (await kept(app)).memories;
  await asks(app, () => app.locator('#mem-list .mem-item', { hasText: 'Biscuit' }).getByRole('button', { name: 'Delete memory' }), 'Owns a corgi named Biscuit', all, 'Delete');
  await app.evaluate(() => document.querySelectorAll('.sheet.open [data-close]').forEach((x) => x.click()));
  await app.click('#persona-name-btn');
  await app.click('#chat-mem-box summary');
  await asks(app, () => app.locator('#chat-mem-list .cm-item', { hasText: 'Cebu' }).getByRole('button', { name: 'Delete memory' }), 'Lives in Cebu', all, 'Delete');
});

test('a regex script and a hook; an empty one goes without a question', async ({ app }) => {
  await tap(app, 'open-regex');
  const del = () => app.locator('.rule-card .rule-head button[title="Delete"]').first();
  await asks(app, del, 'No dashes', async () => (await kept(app)).regexScripts, 'Delete');
  await app.evaluate(() => document.querySelectorAll('.sheet.open [data-close]').forEach((x) => x.click()));
  await tap(app, 'open-hooks');
  await asks(app, del, 'Tests', async () => (await kept(app)).hooks, 'Delete');
  await app.click('#rules-add');
  await expect(app.locator('.rule-card')).toHaveCount(1);
  await del().click();
  await expect(app.locator('.rule-card')).toHaveCount(0);
  await expect(app.locator('#choose-sheet')).not.toHaveClass(/open/);
});

test('a flashcard', async ({ app }) => {
  await app.fill('#input', '/cards');
  await app.click('#send-btn');
  const sheet = app.locator('#cards-sheet');
  await sheet.getByText('Capitals').first().click();
  const del = () => sheet.getByRole('button', { name: 'Delete', exact: true });
  await sheet.getByText('Capital of France?').first().click();
  await asks(app, del, 'Capital of France?', async () => (await kept(app)).decks[0].cards, 'Delete');
});

test('comments on changed lines that were not sent yet', async ({ app }) => {
  await app.fill('#input', `DOCALLS ${JSON.stringify([['write_file', { path: 'app.js', content: 'one\ntwo\n' }]])}`);
  await app.click('#send-btn');
  await app.waitForFunction(() => !document.body.classList.contains('streaming') && document.querySelector('.changes-card'), null, { timeout: 20000 });
  const card = app.locator('.msg.assistant').last().locator('.changes-card');
  await card.locator('> summary').click();
  await card.locator('.ch-file > summary').click();
  await card.locator('.tool-diff .d-add', { hasText: 'two' }).click();
  await app.fill('#text-input', 'why two?');
  await app.click('#text-ok');
  await asks(app, () => card.getByRole('button', { name: 'Remove them' }), '1 comment', () => card.locator('.line-note').allTextContents(), 'Remove');
});
