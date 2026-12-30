import { test, expect, send } from './helpers.js';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

// The chats' Linux folders in Export everything and Import: the questions, the third file, and what is said. The commands the
// app sends to Linux run for real, in this computer's sh.
const MOVE = '/var/tmp/chronicle-move';
let root;
test.beforeEach(async ({ app }) => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'movechats-e2e-'));
  const tmp = path.join(root, 'linux-tmp');
  await app.exposeFunction('__sh', (cmd) => {
    if (/linux-home/.test(cmd)) return /@@STARTED/.test(cmd) ? '@@STARTED\n' : '@@EXIT 0 4096\n'; // not this computer's /root
    if (!/@@|rm -rf/.test(cmd)) return '';
    return execFileSync('/bin/sh', ['-c', cmd.replaceAll(MOVE, tmp).replaceAll("'/mnt'", `'${root}/shell/work'`)], { encoding: 'utf8' });
  });
  await app.exposeFunction('__mkdir', (p) => void fs.mkdirSync(path.join(root, p), { recursive: true }));
  await app.exposeFunction('__saveFile', (guest, name) => (/linux-home/.test(guest) ? 4096 : (fs.copyFileSync(guest.replace(MOVE, tmp), path.join(root, name)), fs.statSync(path.join(root, name)).size)));
  await app.exposeFunction('__pickFile', (guest) => (fs.mkdirSync(tmp, { recursive: true }), fs.copyFileSync(path.join(root, 'picked'), guest.replace(MOVE, tmp))));
  await app.addInitScript((root) => {
    if (window !== top) return;
    const gone = () => Promise.reject(new Error('File does not exist'));
    globalThis.__ocmFiles = { mkdir: ({ path }) => globalThis.__mkdir(path), getUri: async ({ path }) => ({ uri: `file://${root}/${path}` }), readdir: gone, stat: gone, deleteFile: gone, rmdir: gone };
    globalThis.__ocmShell = {
      status: async () => ({ available: true, installed: true }),
      exec: async ({ cmd }) => ({ output: await globalThis.__sh(cmd), exitCode: 0 }),
      kill: async () => {},
      addListener: async () => ({ remove() {} }),
    };
    globalThis.__ocmPhoneFolder = {
      exportLinuxFile: async (o) => ({ name: o.name, folder: 'Download/Chronicle', bytes: await globalThis.__saveFile(o.guest, o.name) }),
      pickIntoLinux: async (o) => (await globalThis.__pickFile(o.guest), { bytes: 4096, name: 'picked' }),
      addListener: async () => ({ remove() {} }),
    };
  }, root);
  await app.reload();
  await app.waitForSelector('body[data-ready="1"]');
});
test.afterEach(() => fs.rmSync(root, { recursive: true, force: true }));
const git = (cwd, ...a) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'commit.gpgsign=false', ...a], { cwd, encoding: 'utf8' }).trim();
const data = (app) => app.evaluate(() => {
  document.querySelector('#open-settings').click();
  document.querySelector('.set-item[data-page="data"]').click();
});
const chatId = (app) => app.evaluate(() => new Promise((res) => { const q = globalThis.__ocmChatsReq(); q.onsuccess = () => res(q.result[0].id); }));

test('the git project of a chat goes out as a third file, when asked, and comes back; what is there is not replaced', async ({ app }) => {
  await send(app, 'hello project');
  const id = await chatId(app);
  const dir = path.join(root, 'shell/work', id);
  fs.mkdirSync(dir, { recursive: true });
  git(dir, 'init', '-q');
  fs.writeFileSync(path.join(dir, 'a.txt'), 'one');
  git(dir, 'add', '.');
  git(dir, 'commit', '-qm', 'one');
  const asked = [];
  let yes = false; // to the question about the chats' folders
  app.on('dialog', (d) => (asked.push(d.message()), yes || !/^Also save the chats/.test(d.message()) ? d.accept() : d.dismiss()));
  await data(app);
  const status = app.locator('#move-status');
  // no: the rest is exported as before
  await Promise.all([app.waitForEvent('download'), app.click('#move-export')]);
  await expect(status).toContainText('Everything exported', { timeout: 20000 });
  await expect(status).toContainText('Linux home folder:');
  await expect(status).not.toContainText('The chats\' Linux folders');
  expect(asked[1]).toMatch(/1 chat, 1 git project, .* before packing\./);
  yes = true;
  await Promise.all([app.waitForEvent('download'), app.click('#move-export')]);
  await expect(status).toContainText('The chats\' Linux folders: chronicle-linux-chats-', { timeout: 20000 });
  expect(fs.existsSync(path.join(root, 'linux-tmp'))).toBe(false); // nothing left in Linux
  fs.renameSync(path.join(root, fs.readdirSync(root).find((f) => f.startsWith('chronicle-linux-chats-'))), path.join(root, 'picked'));

  // the new phone: the chat is there, its Linux folder has a file only
  fs.rmSync(dir, { recursive: true });
  fs.mkdirSync(dir);
  fs.writeFileSync(path.join(dir, 'a.txt'), 'newer');
  await app.click('#move-linux-import');
  await expect(status).toContainText('✓ Linux folders of 1 chat imported.', { timeout: 20000 });
  await expect(status).toContainText('1 file here differs from the imported one and stays. The imported one is in the folder “imported-files” of the chat');
  expect(asked.at(-1)).toMatch(/^Import the Linux folders of 1 chat \(.*, 1 git project\)\?/);
  expect(git(dir, 'log', '--format=%s')).toBe('one');
  expect(git(dir, 'status', '--short')).toBe('M a.txt\n?? imported-files/');
  expect([fs.readFileSync(path.join(dir, 'a.txt'), 'utf8'), fs.readFileSync(path.join(dir, 'imported-files/a.txt'), 'utf8')]).toEqual(['newer', 'one']);
  // once more: the project is here now
  await app.click('#move-linux-import');
  await expect(status).toContainText('1 git project was already here and stays as it is', { timeout: 20000 });
  expect(asked.at(-1)).toContain('1 git project is already here and stays as it is');
  expect(fs.existsSync(path.join(root, 'linux-tmp'))).toBe(false);
});

test('a file of other chats changes nothing, and what a closed app left goes at the next start', async ({ app }) => {
  await send(app, 'hello other');
  fs.mkdirSync(path.join(root, 'chronicle-linux-chats/someone'), { recursive: true });
  fs.writeFileSync(path.join(root, 'chronicle-linux-chats/someone/x'), 'x');
  execFileSync('tar', ['-czf', path.join(root, 'picked'), '-C', root, 'chronicle-linux-chats/']);
  app.on('dialog', (d) => d.accept());
  await data(app);
  await app.click('#move-linux-import');
  await expect(app.locator('#move-status')).toContainText('none of the file\'s chats is on this phone', { timeout: 20000 });
  await expect(app.locator('#move-export')).toBeEnabled();
  expect(fs.existsSync(path.join(root, 'shell/work/someone'))).toBe(false);
  fs.mkdirSync(path.join(root, 'linux-tmp'), { recursive: true });
  fs.writeFileSync(path.join(root, 'linux-tmp/import.tar.gz'), 'big');
  await app.evaluate(() => localStorage.setItem('ocm_moveChats', '1'));
  await app.reload();
  await app.waitForSelector('body[data-ready="1"]');
  await expect.poll(() => fs.existsSync(path.join(root, 'linux-tmp')), { timeout: 15000 }).toBe(false);
  await expect.poll(() => app.evaluate(() => localStorage.getItem('ocm_moveChats'))).toBe(null);
});
