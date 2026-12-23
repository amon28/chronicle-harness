// Decision 614: files, exports and imports. The rules (what stays out of a zip, which paths are left alone, how an
// export is read…) are in tests/unit/*614.test.js; this is what the screens do.
import { readFileSync } from 'node:fs';
import { strFromU8, unzipSync, zipSync } from 'fflate';
import { test, expect, send, closeSheets, lastRequest } from './helpers.js';
import { installFakeLinux } from './linuxfiles-fake.js';
import { makePdf } from '../unit/helpers/pdf.js';

const enc = (s) => new TextEncoder().encode(s);
const kv = (app, key) =>
  app.evaluate(
    (key) =>
      new Promise((res) => {
        const r = indexedDB.open('chronicle');
        r.onsuccess = () => {
          const q = r.result.transaction('kv').objectStore('kv').get(key);
          q.onsuccess = () => res(q.result ?? null);
        };
      }),
    key,
  );
const press = (app, sel) => app.evaluate((s) => document.querySelector(s).click(), sel);
const restart = async (app) => {
  await app.reload();
  await app.waitForSelector('body[data-ready="1"]');
};
const openData = async (app) => {
  await app.click('#menu-btn');
  await app.click('#open-settings');
  await app.click('.set-item[data-page="data"]');
};
const choose = (app, text) => app.locator('#choose-list .menu-item', { hasText: text }).first().click();
const chatsNow = (app) => app.evaluate(() => new Promise((res) => (globalThis.__ocmChatsReq().onsuccess = (e) => res(e.target.result))));

// ---------- 1. a scanned PDF ----------
const scan = { name: 'letter.pdf', mimeType: 'application/pdf', buffer: Buffer.from(makePdf(['', '', ''])) };

test.describe('a scanned PDF, with a model that sees pictures', () => {
  test.use({ appSettings: { visionOverride: { 'glm-5.3': true } } });
  test('the pages asked for go along as pictures; a wrong number is asked again', async ({ app, request }) => {
    await app.setInputFiles('#file-input', scan);
    await expect(app.locator('#choose-title')).toHaveText('letter.pdf is a scan');
    await expect(app.locator('#choose-list .menu-item').first()).toContainText('tokens');
    await choose(app, 'Choose pages');
    await app.fill('#text-input', '9');
    await app.click('#text-ok');
    await expect(app.locator('#text-input')).toHaveValue('9'); // still asking
    await app.fill('#text-input', '1, 3');
    await app.click('#text-ok');
    await expect(app.locator('#attachments .thumb')).toHaveCount(2);
    await send(app, 'What does it say?');
    const last = (await lastRequest(request)).messages.at(-1);
    expect(last.content.filter((p) => p.type === 'image_url')).toHaveLength(2);
  });
  test('closing the question attaches nothing; a PDF with text is read as before', async ({ app }) => {
    await app.setInputFiles('#file-input', scan);
    await expect(app.locator('#choose-title')).toHaveText('letter.pdf is a scan');
    await closeSheets(app);
    await expect(app.locator('#attachments .thumb, #attachments .file-chip')).toHaveCount(0);
    await app.setInputFiles('#file-input', { ...scan, name: 'text.pdf', buffer: Buffer.from(makePdf(['This page has plenty of real text in it, so nothing needs to be asked about it at all.'])) });
    await expect(app.locator('#attachments .file-chip')).toContainText('text.pdf');
  });
});
test.describe('a scanned PDF, with a model that takes text only', () => {
  test.use({ appSettings: { visionOverride: { 'glm-5.3': false } } });
  test('says so, and offers another model', async ({ app }) => {
    await app.setInputFiles('#file-input', scan);
    await expect(app.locator('#choose-hint')).toContainText('no text recognition of its own');
    await choose(app, 'Pick another model');
    await expect(app.locator('#model-sheet')).toHaveClass(/open/);
  });
});

// ---------- 2. chats with their files ----------
test('Export chats: files off at first, listed when ticked, a key stays out; the zip comes back in as a new chat', async ({ app }) => {
  await send(app, 'the garden plan');
  const id = (await chatsNow(app))[0].id;
  await app.evaluate(
    (id) =>
      new Promise((res) => {
        const r = indexedDB.open('chronicle');
        r.onsuccess = () => {
          const t = r.result.transaction('workspaces', 'readwrite');
          const f = (s) => ({ data: new TextEncoder().encode(s), mtime: Date.now() });
          t.objectStore('workspaces').put({ id, files: { 'plan.md': f('# Beds'), 'keys/id_rsa': f('-----BEGIN OPENSSH PRIVATE KEY-----\nzz\n-----END OPENSSH PRIVATE KEY-----\n') } });
          t.oncomplete = res;
        };
      }),
    id,
  );
  await restart(app);
  await openData(app);
  await app.click('#chats-export');
  await expect(app.locator('#many-go')).toBeDisabled();
  await app.locator('#many-list .many-row').first().locator('input').check();
  await expect(app.locator('#many-opt')).not.toBeChecked();
  await expect(app.locator('#many-more')).toBeHidden();
  await app.locator('#many-opt').check();
  await expect(app.locator('#many-more-title')).toContainText('1 file');
  await expect(app.locator('#many-more-title')).toContainText('1 stay out');
  await expect(app.locator('#many-more-list')).toContainText('id_rsa');
  const [dl] = await Promise.all([app.waitForEvent('download'), app.click('#many-go')]);
  expect(dl.suggestedFilename()).toMatch(/^chronicle-chats-.+\.zip$/);
  const buffer = readFileSync(await dl.path());
  const files = unzipSync(new Uint8Array(buffer));
  const names = Object.keys(files);
  expect(strFromU8(files[names.find((n) => n.endsWith('/plan.md'))])).toBe('# Beds');
  expect(names.some((n) => n.includes('id_rsa'))).toBe(false);
  // and back
  await app.setInputFiles('#st-file', { name: 'chats.zip', mimeType: 'application/zip', buffer });
  await expect(app.locator('#many-title')).toHaveText('Import chats');
  await expect(app.locator('#many-opt')).toBeChecked();
  await app.click('#many-go');
  await expect(app.locator('#toast')).toContainText('Imported 1 chat');
  const all = await chatsNow(app);
  expect(all).toHaveLength(2);
  expect(all.every((c) => c.messages.some((m) => m.content === 'the garden plan'))).toBe(true);
});

test('Settings › Data › Import chats asks which kind of file', async ({ app }) => {
  await openData(app);
  await app.click('#st-import');
  await expect(app.locator('#choose-list .menu-item')).toHaveCount(2);
  const [fc] = await Promise.all([app.waitForEvent('filechooser'), choose(app, 'Chat files')]);
  expect(fc.isMultiple()).toBe(true);
});

// ---------- 4. ChatGPT and Claude ----------
test("a ChatGPT export: pick from the list, into a folder of its own; picked again it says 'imported before'", async ({ app }) => {
  const talk = (n, title, say) => ({
    title,
    conversation_id: 'conv-' + n,
    create_time: 1750000000 + n,
    update_time: 1750000100 + n,
    current_node: 'b',
    mapping: {
      r: { id: 'r', parent: null, children: ['a'], message: null },
      a: { id: 'a', parent: 'r', children: ['b'], message: { id: 'a', author: { role: 'user' }, create_time: 1750000000 + n, content: { content_type: 'text', parts: [say] } } },
      b: { id: 'b', parent: 'a', children: [], message: { id: 'b', author: { role: 'assistant' }, create_time: 1750000050 + n, content: { content_type: 'text', parts: ['An answer.'] } } },
    },
  });
  const buffer = Buffer.from(zipSync({ 'conversations.json': enc(JSON.stringify([talk(1, 'Pasta night', 'How long?'), talk(2, 'Bike tyres', 'Which pressure?')])) }));
  const file = { name: 'export.zip', mimeType: 'application/zip', buffer };
  await app.setInputFiles('#st-file', file);
  await expect(app.locator('#many-title')).toHaveText('Import from ChatGPT');
  await expect(app.locator('#many-list .many-row')).toHaveCount(2);
  await expect(app.locator('#many-go')).toBeDisabled(); // none is ticked for you
  await app.locator('#many-list .many-row', { hasText: 'Pasta night' }).locator('input').check();
  await app.click('#many-go');
  await expect(app.locator('#toast')).toContainText('Imported 1 chat from ChatGPT');
  await expect(app.locator('.msg.user')).toContainText('How long?');
  await app.click('#menu-btn');
  await expect(app.locator('.folder-row')).toContainText('ChatGPT');
  await app.setInputFiles('#st-file', file);
  await expect(app.locator('#many-list .many-row', { hasText: 'Pasta night' })).toContainText('imported before');
  await expect(app.locator('#many-list .many-row', { hasText: 'Bike tyres' })).not.toContainText('imported before');
});

// ---------- 3. the picture history in a backup ----------
test('the picture history goes into a backup only when it is ticked, under a name of its own', async ({ app }) => {
  await send(app, 'hello');
  await openData(app);
  await expect(app.locator('#backup-pics-row')).toBeHidden(); // no history yet
  await app.evaluate(
    () =>
      new Promise((res) => {
        const bytes = Uint8Array.from(atob('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg=='), (c) => c.charCodeAt(0));
        const r = indexedDB.open('chronicle');
        r.onsuccess = () => {
          const s = r.result.transaction('kv', 'readwrite');
          s.objectStore('kv').put(new Blob([bytes], { type: 'image/png' }), 'pic:p1');
          s.objectStore('kv').put({ id: 'p1', at: Date.now(), type: 'image/png', bytes: bytes.length, kind: 'made', w: 1, h: 1, params: { prompt: 'a dot' } }, 'picm:p1');
          s.oncomplete = res;
        };
      }),
  );
  await restart(app);
  await openData(app);
  await expect(app.locator('#backup-pics-row')).toContainText('1 picture');
  await expect(app.locator('#backup-pics')).not.toBeChecked();
  const save = async () => {
    const [dl] = await Promise.all([app.waitForEvent('download'), app.click('#backup-export')]);
    const names = Object.keys(unzipSync(new Uint8Array(readFileSync(await dl.path()))));
    await expect(app.locator('#backup-status')).toContainText('Backed up');
    return names;
  };
  expect((await save()).some((n) => n.endsWith('history.json'))).toBe(false);
  await app.locator('#backup-pics').check();
  expect((await save()).some((n) => n.endsWith('history.json'))).toBe(true);
  await expect(app.locator('#backup-status')).toContainText('1 picture of the picture history');
});

// ---------- 5. Files › Linux ----------
test.describe('Files › Linux', () => {
  test.use({ appSettings: { prefs: { tools: true, toolShell: true } } });
  const row = (app, name) => app.locator('#wsm-list .wsm-row', { hasText: name }).first();
  const start = async (app) => {
    await app.addInitScript(installFakeLinux);
    await app.addInitScript(() => {
      globalThis.__exports = [];
      globalThis.__ocmPhoneFolder = {
        addListener: async () => ({ remove() {} }),
        exportLinuxFile: async (o) => (globalThis.__exports.push(o), { name: o.name || o.guest.split('/').pop(), folder: 'Download/Chronicle', bytes: 2048 }),
      };
    });
    await restart(app);
    await app.click('#menu-btn');
    await app.click('#open-wsm');
    await app.click('#wsm-loc-linux');
    await expect(row(app, 'demogame')).toBeVisible();
  };
  test('delete tells what is lost and asks; the settings folder is refused; rename', async ({ app }) => {
    await start(app);
    await app.click('#wsm-select');
    // .config holds the app's own sign-ins
    await row(app, '.config').locator('input').check();
    await app.click('#wsm-del');
    await expect(app.locator('#toast')).toContainText('left alone');
    await expect(app.locator('#choose-sheet')).not.toHaveClass(/open/);
    await row(app, '.config').locator('input').uncheck();
    await row(app, 'demogame').locator('input').check();
    await app.click('#wsm-del');
    await expect(app.locator('#choose-title')).toHaveText('Delete demogame?');
    await expect(app.locator('#choose-hint')).toContainText('A git project is in it');
    await choose(app, 'Cancel');
    expect(await app.evaluate(() => !!globalThis.__linuxDisk['/root/demogame/README.md'])).toBe(true);
    await app.click('#wsm-rename');
    await app.fill('#text-input', 'game2');
    await app.click('#text-ok');
    await expect(row(app, 'game2')).toBeVisible();
    await app.click('#wsm-select');
    await row(app, 'game2').locator('input').check();
    await app.click('#wsm-del');
    await choose(app, 'Delete');
    await expect(app.locator('#toast')).toContainText('Deleted game2');
    expect(await app.evaluate(() => Object.keys(globalThis.__linuxDisk).some((p) => p.startsWith('/root/game2')))).toBe(false);
    expect(await app.evaluate(() => !!globalThis.__linuxDisk['/root/.config/chronicle/gh-token'])).toBe(true);
    // outside /root there is no Delete
    await app.click('#wsm-goto');
    await app.fill('#text-input', '/tmp');
    await app.click('#text-ok');
    await expect(app.locator('#wsm-crumbs')).toContainText('tmp');
    await expect(app.locator('#wsm-del')).toBeHidden();
    await expect(app.locator('#wsm-rename')).toBeHidden();
  });
  test('a folder is saved as one .tar.gz, and what stayed out is said', async ({ app }) => {
    await start(app);
    await app.click('#wsm-select');
    await row(app, 'demogame').locator('input').check();
    await app.click('#wsm-download');
    await expect(app.locator('#toast')).toContainText('Saved demogame.tar.gz', { timeout: 10000 });
    await expect(app.locator('#toast')).toContainText('1 file with keys or sign-ins left out');
    expect((await app.evaluate(() => globalThis.__exports)).at(-1)).toMatchObject({ name: 'demogame.tar.gz' });
  });
});

// ---------- 6. packs ----------
test('Check for newer versions: found at its link, installed only after the review, my own change kept', async ({ app }) => {
  const url = 'https://packs.example.com/kit.json';
  let version = '1.0';
  const pack = () => ({ chronicle_pack: 1, id: 'kit', name: 'Kit', version, snippets: [{ cmd: 'tighten', title: 'Tighten', text: `Tighter ${version}: {{text}}` }, ...(version === '1.0' ? [] : [{ cmd: 'loosen', title: 'Loosen', text: 'Looser: {{text}}' }])] });
  await app.route(url, (r) => r.fulfill({ status: 200, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: JSON.stringify(pack()) }));
  await app.click('#menu-btn');
  await app.click('#open-settings');
  await press(app, '#settings-packs');
  await expect(app.locator('#pk-check')).toBeHidden(); // nothing from a link yet
  await app.fill('#pk-url', url);
  await app.click('#pk-import');
  await app.click('#pk-install');
  await expect(app.locator('#pk-list')).toContainText('Kit 1.0');
  await app.click('#pk-check');
  await expect(app.locator('#toast')).toContainText('Nothing new');
  version = '1.1';
  await app.click('#pk-check');
  await expect(app.locator('#pk-list')).toContainText('Version 1.1 is out');
  await expect(app.locator('#pk-list')).toContainText('Kit 1.0'); // looking installed nothing
  await app.locator('#pk-list .act', { hasText: 'Look' }).click();
  await expect(app.locator('#pk-diff')).toContainText('New:');
  await expect(app.locator('#pk-keep-row')).toBeHidden(); // nothing of mine in it
  await expect(app.locator('#pk-install')).toHaveText('Update');
  await app.click('#pk-install');
  await expect(app.locator('#pk-list')).toContainText('Kit 1.1');
});

// ---------- 8. LoRAs in Settings › Storage ----------
test('LoRAs have a row each: one is moved, one deleted, a half download can only be deleted', async ({ app }) => {
  await app.addInitScript(() => {
    const MB = 1024 ** 2;
    const st = (globalThis.__stg = { removed: [], copied: [] });
    globalThis.__ocmModelStore = {
      list: async () => ({ models: [] }),
      remove: async () => ({}),
      temp: async () => ({ bytes: 0, items: [] }),
      device: async () => ({}),
      addListener: async () => ({ remove() {} }),
      usage: async () => ({
        total: 900 * MB,
        free: 9000 * MB,
        linux: { installed: false, system: 0, home: 0, claude: 0, other: 0 },
        areas: {
          models: [{ name: 'anima-loras', bytes: 600 * MB, folder: true }],
          loras: [{ name: 'Ink_wash.safetensors', bytes: 300 * MB }, { name: 'Soft_light.safetensors', bytes: 200 * MB }, { name: 'Half.safetensors.part', bytes: 100 * MB }].filter((x) => !st.removed.some((r) => r[1] === x.name)),
          cache: [],
          claude: [],
          chatFolders: [],
          other: [],
        },
      }),
      removeUsage: async ({ area, names }) => (names.forEach((n) => st.removed.push([area, n])), { freed: 1, kept: [] }),
      copyOut: async (o) => (st.copied.push(o), { copied: o.names, failed: [] }),
    };
    globalThis.__ocmPhoneFolder = { pick: async () => ({ uri: 'content://sdcard/tree/Backup', name: 'Backup' }), write: async () => ({}), remove: async () => ({}) };
  });
  await restart(app);
  await app.click('#menu-btn');
  await app.click('#open-settings');
  await app.click('.set-item[data-page="storage"]');
  const group = app.locator('.storage-group', { hasText: 'LoRAs (2)' });
  await expect(group.locator('summary')).toContainText('600');
  if (!(await group.locator('.storage-row').first().isVisible())) await group.locator('summary').click();
  await expect(group.locator('.storage-row')).toHaveCount(3);
  await group.locator('.storage-row', { hasText: 'Ink' }).locator('input').check();
  await group.locator('.storage-row', { hasText: 'Half' }).locator('input').check();
  app.once('dialog', (d) => d.accept());
  await app.click('#stg-move');
  await expect.poll(() => app.evaluate(() => globalThis.__stg.copied)).toEqual([{ area: 'loras', names: ['Ink_wash.safetensors'], uri: 'content://sdcard/tree/Backup', into: 'Chronicle/Models/LoRAs' }]);
  await expect.poll(() => app.evaluate(() => globalThis.__stg.removed)).toEqual([['loras', 'Ink_wash.safetensors']]);
  await expect(app.locator('#stg-sel')).toContainText('1 selected'); // the half download stays
  app.once('dialog', (d) => d.accept());
  await app.click('#stg-delete');
  await expect.poll(() => app.evaluate(() => globalThis.__stg.removed.at(-1))).toEqual(['loras', 'Half.safetensors.part']);
});

// ---------- 9. folders like projects ----------
test.describe('a folder with its own instructions and defaults', () => {
  test.use({
    appSettings: {
      personas: [
        { id: 'general', name: 'General', prompt: 'You are helpful.' },
        { id: 'wren', name: 'Wren', prompt: 'You are Wren.' },
      ],
      defaultPersonaId: 'general',
      folders: [{ id: 'f_a', name: 'Garden', mode: 'chat', createdAt: 1 }],
    },
  });
  test('go with its chats only; a new chat in it has its persona, model and shared files; other chats do not', async ({ app, request }) => {
    await app.click('#menu-btn');
    await app.click('.folder-row .conv-more');
    await app.click('#fm-setup');
    await app.fill('#fm-prompt', 'Heavy clay, north-facing.');
    await app.selectOption('#fm-persona', 'wren');
    await app.selectOption('#fm-model', 'kimi-k3');
    await app.selectOption('#fm-files', 'new');
    await app.click('#fm-setup-save');
    await expect(app.locator('#toast')).toContainText('instructions, persona, model, shared files');
    await app.click('.folder-row .conv-more');
    await expect(app.locator('#fm-setup-now')).toContainText('instructions');
    await app.click('#fm-new-chat');
    await send(app, 'What grows here?');
    const inside = await lastRequest(request);
    expect(inside.model).toBe('kimi-k3');
    expect(inside.messages[0].content).toContain('You are Wren.');
    expect(inside.messages[0].content).toContain('Heavy clay, north-facing.');
    const ws = (await kv(app, 'settings')).workspaces;
    expect(ws.map((w) => w.name)).toEqual(['Garden']);
    expect((await chatsNow(app))[0]).toMatchObject({ folderId: 'f_a', workspace: ws[0].id });
    // an ordinary new chat is as before
    await app.click('#menu-btn');
    await app.click('#drawer-new');
    await send(app, 'Hi');
    const outside = await lastRequest(request);
    expect(outside.model).toBe('glm-5.3');
    expect(outside.messages[0].content).not.toContain('Heavy clay');
    expect(outside.messages[0].content).toContain('You are helpful.');
  });
  test('Cancel changes nothing', async ({ app }) => {
    await app.click('#menu-btn');
    await app.click('.folder-row .conv-more');
    await app.click('#fm-setup');
    await app.fill('#fm-prompt', 'something');
    await app.click('#folder-menu [data-close]'); // ✕ asks first
    await expect(app.locator('#choose-title')).toHaveText('Discard your changes?');
    await choose(app, 'Keep editing');
    await app.click('#fm-setup-cancel');
    await expect(app.locator('#fm-actions')).toBeVisible();
    expect((await kv(app, 'settings')).folders[0].prompt).toBeUndefined();
  });
});
