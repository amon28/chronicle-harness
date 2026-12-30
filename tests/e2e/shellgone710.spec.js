// Decision 710: each chat that used Linux keeps a shell (two processes on the phone). A deleted chat's stayed until the app was closed.
import { test, expect } from './helpers.js';

test.use({ appSettings: { prefs: { tools: true, toolShell: true } } });

test("a deleted chat's shell is let go; the other chat's stays", async ({ app }) => {
  await app.addInitScript(() => {
    globalThis.__kills = [];
    globalThis.__used = new Set();
    let manifest = '';
    globalThis.__ocmShell = {
      status: async () => ({ available: true, installed: true, abi: 'arm64-v8a' }),
      exec: async ({ id, cmd }) => {
        if (id.startsWith('chat:')) globalThis.__used.add(id);
        if (cmd.includes("cat > '/usr/local/bin/.toolkit'")) {
          manifest = [...cmd.matchAll(/^([0-9a-f]{64})  (job|doctor|toolkit-pull)$/gm)].map((m) => m[1] + '  ' + m[2]).join('\n');
          return { output: '', exit: 0 };
        }
        if (cmd.includes("sha256sum 'job'")) return { output: manifest, exit: manifest ? 0 : 1 };
        return { output: '', exit: 0 };
      },
      kill: async (o) => void globalThis.__kills.push(o),
      addListener: async () => ({ remove() {} }),
    };
  });
  await app.reload();
  await app.waitForSelector('body[data-ready="1"]');
  app.on('dialog', (d) => d.accept());
  for (const n of ['first', 'second']) {
    await app.evaluate(() => document.querySelector('#drawer-new').click());
    await app.fill('#input', `DOCALLS [["shell",{"command":"echo ${n}"}]]`);
    await app.click('#send-btn');
    await expect(app.locator('.msg.assistant').last()).toContainText('RESULTS', { timeout: 30000 });
    await app.waitForFunction(() => !document.body.classList.contains('streaming'));
  }
  const used = await app.evaluate(() => [...globalThis.__used]);
  expect(used.length).toBe(2);
  await app.evaluate(() => (globalThis.__kills = []));
  await app.click('#menu-btn');
  await app.click('.conv-item.active .conv-more');
  await app.click('#cm-delete');
  // let go, not killed: a server it left running with nohup ends in its own time, as when the app's page closes
  await expect.poll(() => app.evaluate(() => globalThis.__kills)).toEqual([{ id: used[1], spare: true }]);
});

test('the syntax check has one shell for all chats', async ({ app }) => {
  await app.addInitScript(() => {
    globalThis.__checks = [];
    globalThis.__ocmShell = {
      status: async () => ({ available: true, installed: true, abi: 'arm64-v8a' }),
      exec: async ({ id, cmd }) => (cmd.includes('ast.parse') && globalThis.__checks.push(id), { output: '', exit: 0 }),
      kill: async () => {},
      addListener: async () => ({ remove() {} }),
    };
  });
  await app.reload();
  await app.waitForSelector('body[data-ready="1"]');
  for (const n of [1, 2]) {
    await app.evaluate(() => document.querySelector('#drawer-new').click());
    await app.fill('#input', 'DOCALLS [["write_file",{"path":"a.py","content":"print(1)"}]]');
    await app.click('#send-btn');
    await expect(app.locator('.msg.assistant').last()).toContainText('RESULTS', { timeout: 30000 });
    await app.waitForFunction(() => !document.body.classList.contains('streaming'));
    await expect.poll(() => app.evaluate(() => globalThis.__checks)).toEqual(Array(n).fill('check'));
  }
});
