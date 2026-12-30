import { test, expect, MOCK } from './helpers.js';

// A shell command that only looks (ls, cat, git status…) is a read (docs/DECISIONS.md 401): 🛡 Ask first does not ask
// about it and plan mode does not block it; a command that changes something still asks / is blocked.

const standIns = () => {
  globalThis.__cmds = [];
  globalThis.__ocmShell = {
    status: async () => ({ available: true, installed: true, abi: 'arm64-v8a' }),
    exec: ({ cmd }) => {
      globalThis.__cmds.push(cmd);
      return Promise.resolve({ output: '', exit: 0 });
    },
    kill: async () => {},
    addListener: async () => ({ remove() {} }),
  };
};
const ran = (app, part) => app.evaluate((p) => globalThis.__cmds.some((c) => c.includes(p)), part);
const toolResults = async (request) => {
  const reqs = (await (await request.get(MOCK + '/__requests')).json()).filter((r) => r.messages);
  return reqs.at(-1).messages.filter((m) => m.role === 'tool').map((m) => String(m.content));
};
const finished = (app) => app.waitForFunction(() => !document.body.classList.contains('streaming'), null, { timeout: 30000 });
const mode = async (app, m) => {
  await app.click('#mode-btn');
  await app.locator(`#perm-options .menu-item[data-perm="${m}"]`).click();
};

test.describe('read-only shell commands', () => {
  test.use({ appSettings: { prefs: { tools: true, toolShell: true } } });
  test.beforeEach(async ({ app }) => {
    await app.addInitScript(standIns);
    await app.reload();
    await app.waitForSelector('body[data-ready="1"]');
  });

  test('🛡 Ask first asks only about the command that writes', async ({ app, request }) => {
    await mode(app, 'ask');
    await expect(app.locator('#mode-btn')).toHaveText('🛡 Ask first');
    await app.fill('#input', 'DOCALLS [["shell",{"command":"ls -la"}],["shell",{"command":"git status"}],["shell",{"command":"touch made.txt"}]]');
    await app.click('#send-btn');
    await expect(app.locator('#ask-question')).toContainText('Allow 💻 Linux shell?');
    // the first question is about the write: the two looks ran without one before it
    expect(await ran(app, 'touch made.txt')).toBe(false);
    expect(await ran(app, 'ls -la')).toBe(true);
    expect(await ran(app, 'git status')).toBe(true);
    await app.locator('#ask-options button', { hasText: 'Deny' }).click();
    await finished(app);
    expect(await ran(app, 'touch made.txt')).toBe(false);
    const res = await toolResults(request);
    expect(res.filter((r) => /did not allow/.test(r))).toHaveLength(1);
    expect(res[2]).toContain('did not allow');
  });

  test('plan mode lets the shell look around and blocks a change', async ({ app, request }) => {
    await mode(app, 'plan');
    await expect(app.locator('#mode-btn')).toHaveText('📋 Plan');
    await app.fill('#input', 'DOCALLS [["shell",{"command":"cat README.md | head -20"}],["shell",{"command":"rm -f old.txt"}]]');
    await app.click('#send-btn');
    await finished(app);
    expect(await ran(app, 'cat README.md')).toBe(true);
    expect(await ran(app, 'rm -f old.txt')).toBe(false);
    const res = await toolResults(request);
    expect(res[0]).not.toContain('plan mode is on');
    expect(res[1]).toContain('plan mode is on');
  });
});

test.describe('reads side by side', () => {
  test.use({ appSettings: { prefs: { tools: true, toolShell: true } } });

  test('a read_file next to a shell look does not wait for it', async ({ app }) => {
    await app.addInitScript(() => {
      globalThis.__cmds = [];
      let release;
      globalThis.__held = new Promise((r) => (release = r));
      globalThis.__release = release;
      globalThis.__ocmShell = {
        status: async () => ({ available: true, installed: true, abi: 'arm64-v8a' }),
        exec: async ({ cmd }) => {
          globalThis.__cmds.push(cmd);
          if (cmd.includes('slow-look')) await globalThis.__held; // the look takes as long as the test wants
          return { output: '', exit: 0 };
        },
        kill: async () => {},
        addListener: async () => ({ remove() {} }),
      };
    });
    await app.reload();
    await app.waitForSelector('body[data-ready="1"]');
    await app.fill('#input', 'DOCALLS [["write_file",{"path":"notes.txt","content":"hello\\n"}],["shell",{"command":"grep -rn slow-look /workspace"}],["read_file",{"path":"notes.txt"}]]');
    await app.click('#send-btn');
    await app.waitForFunction(() => globalThis.__cmds.some((c) => c.includes('slow-look')));
    // the shell is still busy, and the read beside it is already done
    await expect(app.locator('.tool-card').filter({ hasText: 'slow-look' })).toHaveClass(/\brunning\b/);
    await expect(app.locator('.tool-card', { hasText: 'notes.txt' }).last()).not.toHaveClass(/\brunning\b/);
    await expect(app.locator('.tool-card', { hasText: 'notes.txt' }).last()).toContainText('✓');
    await app.evaluate(() => globalThis.__release());
    await app.waitForFunction(() => !document.body.classList.contains('streaming'), null, { timeout: 30000 });
  });
});

// the looks of one step run in the order asked: the shell keeps the folder a cd went to (switch call-order)
test.describe('shell looks in the order asked', () => {
  test.use({ appSettings: { prefs: { tools: true, toolShell: true } } });
  test.beforeEach(async ({ app }) => {
    await app.addInitScript(() => {
      globalThis.__cmds = [];
      const at = {}; // each shell's own folder
      globalThis.__ocmShell = {
        status: async () => ({ available: true, installed: true, abi: 'arm64-v8a' }),
        exec: async ({ cmd, id }) => {
          globalThis.__cmds.push(cmd);
          if (cmd.includes('@@PWD')) await new Promise((r) => setTimeout(r, 300)); // where is the shell? asked for some commands only
          if (cmd.includes('slow-look')) await new Promise((r) => (globalThis.__release = r));
          const to = /cd (\/root\/\w+)/.exec(cmd);
          if (to) at[id] = to[1];
          const cwd = at[id] || '/root';
          if (cmd.includes('@@PWD')) return { output: `@@PWD ${cwd}\n`, exit: 0 };
          if (cmd.includes('cat config.json')) return { output: `the settings of ${cwd}\n`, exit: 0 };
          return { output: '', exit: 0 };
        },
        kill: async () => {},
        addListener: async () => ({ remove() {} }),
      };
    });
    await app.reload();
    await app.waitForSelector('body[data-ready="1"]');
  });

  test('a file is read before the cd that stands behind it', async ({ app, request }) => {
    await app.fill('#input', 'DOCALLS [["shell",{"command":"cd /root/a && ls"}]]');
    await app.click('#send-btn');
    await finished(app);
    await app.fill('#input', 'DOCALLS [["shell",{"command":"cat config.json"}],["shell",{"command":"cd /root/b && ls"}]]');
    await app.click('#send-btn');
    await finished(app);
    const res = await toolResults(request);
    expect(res.at(-2)).toContain('the settings of /root/a');
    // and the second look is in the same shell, not in a fresh one beside it
    expect(await ran(app, 'cd /root/b')).toBe(true);
    expect(res.at(-1)).not.toContain('fresh shell');
  });

  test('switched off, the cd overtakes the file as before', async ({ app, request }) => {
    await app.evaluate(() => localStorage.setItem('speed:call-order', '0'));
    await app.fill('#input', 'DOCALLS [["shell",{"command":"cd /root/a && ls"}]]');
    await app.click('#send-btn');
    await finished(app);
    await app.fill('#input', 'DOCALLS [["shell",{"command":"cat config.json"}],["shell",{"command":"cd /root/b && ls"}]]');
    await app.click('#send-btn');
    await finished(app);
    expect((await toolResults(request)).at(-2)).not.toContain('the settings of /root/a');
  });

  test('Stop: a look that waits for the one before it does not run', async ({ app }) => {
    await app.fill('#input', 'DOCALLS [["shell",{"command":"ls slow-look"}],["shell",{"command":"ls second-look"}]]');
    await app.click('#send-btn');
    await app.waitForFunction(() => !!globalThis.__release);
    await app.waitForTimeout(400); // a tap in the same moment as Send is not Stop (decision 709)
    await app.click('#send-btn');
    await finished(app);
    await app.evaluate(() => globalThis.__release());
    await app.waitForTimeout(500);
    expect(await ran(app, 'second-look')).toBe(false);
    const chats = await app.evaluate(() => new Promise((res) => (globalThis.__ocmChatsReq().onsuccess = (e) => res(e.target.result))));
    const calls = chats.flatMap((c) => c.messages).flatMap((m) => m.rounds || []).flatMap((r) => r.calls);
    expect(calls.map((c) => c.status)).toEqual(['cancelled', 'cancelled']);
  });
});

// a clone outside /workspace (decision 402): what the shell changes in it reaches the done check and the card under the
// reply, though it is not mirrored into the app
test.describe('clones outside /workspace', () => {
  test.use({ appSettings: { prefs: { tools: true, toolShell: true, checkWork: true } } });

  test('a shell edit in a clone under /root is listed and checked', async ({ app, request }) => {
    await app.addInitScript(() => {
      globalThis.__cmds = [];
      globalThis.__hash = 'a'.repeat(40);
      globalThis.__ocmShell = {
        status: async () => ({ available: true, installed: true, abi: 'arm64-v8a' }),
        exec: async ({ cmd }) => {
          globalThis.__cmds.push(cmd);
          if (cmd.includes('git clone')) return { output: "Cloning into 'proj'...\n", exit: 0 };
          if (cmd.includes('.ocm-pl')) return { output: `\u001e/root/proj\n${globalThis.__hash} src/a.js\n`, exit: 0 };
          return { output: '', exit: 0 };
        },
        kill: async () => {},
        addListener: async () => ({ remove() {} }),
      };
    });
    await app.reload();
    await app.waitForSelector('body[data-ready="1"]');
    const looks = () => app.evaluate(() => globalThis.__cmds.filter((c) => c.includes('.ocm-pl')).length);
    const send = async (t) => {
      await app.fill('#input', t);
      await app.click('#send-btn');
      await app.waitForFunction(() => !document.body.classList.contains('streaming'), null, { timeout: 30000 });
    };
    await send('DOCALLS [["shell",{"command":"cd /root && git clone https://example.com/proj"}]]');
    expect(await looks()).toBe(0); // nothing outside to look at before the clone
    await send('DOCALLS [["shell",{"command":"cat /root/proj/src/a.js"}]]');
    expect(await looks()).toBe(0); // a command that only reads does not look
    await send('DOCALLS [["shell",{"command":"sed -i s/old/new/ /root/proj/src/a.js"}]]');
    expect(await looks()).toBe(1);
    const reqs = (await (await request.get(MOCK + '/__requests')).json()).filter((r) => r.messages);
    const tool = reqs.flatMap((r) => r.messages).filter((m) => m.role === 'tool' && String(m.content).includes('Changed outside /workspace'));
    expect(tool.length).toBeGreaterThan(0);
    expect(String(tool[0].content)).toContain('/root/proj/src/a.js');
    const notes = reqs.filter((r) => /^\[Done check – from the app/.test(String(r.messages.at(-1)?.content || '')));
    expect(notes.at(-1).messages.at(-1).content).toContain('exactly these files: /root/proj/src/a.js');
    const reply = app.locator('.msg.assistant').last();
    await expect(reply.locator('.outside-card summary')).toHaveText('🐧 1 file changed outside /workspace');
    await reply.locator('.outside-card summary').click();
    await expect(reply.locator('.outside-card')).toContainText('Undo does not bring these back');
    await expect(reply.locator('.outside-card .ch-outside')).toHaveText('/root/proj/src/a.js');
    // the same content again is not a new change
    await send('DOCALLS [["shell",{"command":"touch /root/proj/src/a.js"}]]');
    expect(await looks()).toBe(2);
    await expect(app.locator('.msg.assistant').last().locator('.outside-card')).toHaveCount(0);
    // a new edit is
    await app.evaluate(() => (globalThis.__hash = 'b'.repeat(40)));
    await send('DOCALLS [["shell",{"command":"echo x >> /root/proj/src/a.js"}]]');
    await expect(app.locator('.msg.assistant').last().locator('.outside-card')).toHaveCount(1);
  });
});
