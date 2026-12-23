import { test, expect, MOCK } from './helpers.js';

// Decision 592: after an edit the project's own checker runs in the chat's Linux, and its errors go back to the agent.
const shell = (app, out) =>
  app.addInitScript((o) => {
    globalThis.__cmds = [];
    globalThis.__ocmShell = {
      status: async () => ({ available: true, installed: true }),
      addListener: async () => ({ remove() {} }),
      kill: async () => {},
      exec: async ({ cmd, id }) => (globalThis.__cmds.push({ cmd, id }), { output: cmd.includes('@@CHECK') ? o : '', exit: 0 }),
    };
  }, out);
const write = async (app) => {
  await app.reload();
  await app.waitForSelector('body[data-ready="1"]');
  await app.fill('#input', `DOCALLS ${JSON.stringify([['write_file', { path: 'src/a.ts', content: 'let n: number = "x";\n' }]])}`);
  await app.click('#send-btn');
  await expect(app.locator('.tool-card, .tool-row').first()).toBeVisible({ timeout: 20000 });
  await app.waitForFunction(() => !document.body.classList.contains('streaming'));
};
const sent = async (request) => JSON.stringify((await (await request.get(MOCK + '/__requests')).json()).filter((r) => r.messages).at(-1)?.messages || []);
const checks = (app) => app.evaluate(() => globalThis.__cmds.filter((c) => c.cmd.includes('@@CHECK')));
const OUT = "@@CHECK tsc /workspace\nsrc/a.ts(1,5): error TS2322: Type 'string' is not assignable to type 'number'.\n@@END 2\n@@DONE\n";

test.describe('on', () => {
  test.use({ appSettings: { prefs: { tools: true, toolShell: true } } });
  test('a type error goes back with the edit, checked in a shell of its own', async ({ app, request }) => {
    await shell(app, OUT);
    await write(app);
    await expect.poll(() => sent(request)).toContain('src/a.ts:1:5 TS2322');
    const c = await checks(app);
    expect(c).toHaveLength(1);
    expect(c[0].id).toMatch(/:check$/);
  });
  test('nothing to check with: nothing is said', async ({ app, request }) => {
    await shell(app, '@@DONE\n');
    await write(app);
    expect(await checks(app)).toHaveLength(1);
    expect(await sent(request)).not.toContain('Checks by the project');
  });
});
for (const [name, appSettings] of [
  ['switched off', { prefs: { tools: true, toolShell: true, codeCheck: false } }],
  ['the shell needs your OK', { prefs: { tools: true, toolShell: true }, toolPerms: { shell: 'ask' } }],
  ['the shell is off', { prefs: { tools: true, toolShell: false } }],
])
  test.describe(name, () => {
    test.use({ appSettings });
    test(`${name}: no check runs`, async ({ app }) => {
      await shell(app, OUT);
      await write(app);
      expect(await checks(app)).toHaveLength(0);
    });
  });
