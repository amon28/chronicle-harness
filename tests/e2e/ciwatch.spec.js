import { test, expect, MOCK } from './helpers.js';

// Decision 591: a push in the agent's shell is followed; its failed GitHub Actions run is said, and "Fix it" gives the
// log to the chat's model – not before it is tapped.
test.use({ appSettings: { githubToken: 'gho_mocktoken1234567890', githubUser: { login: 'tester' }, prefs: { tools: true, toolShell: true } } });
const run = (status, conclusion) => ({ id: 9, name: 'CI', head_sha: 'def5678aabbcc', head_branch: 'main', status, conclusion, html_url: 'https://github.com/tester/demo/actions/runs/9', created_at: new Date().toISOString() });

const shell = async (app) => {
  await app.addInitScript(() => {
    globalThis.__ocmGithubBase = { web: `${globalThis.__MOCK}/gh`, api: `${globalThis.__MOCK}/ghapi` };
    globalThis.__ocmCiMs = 300;
    globalThis.__ocmShell = {
      status: async () => ({ available: true, installed: true }),
      addListener: async () => ({ remove() {} }),
      kill: async () => {},
      exec: async ({ cmd }) => ({ output: /git push/.test(cmd) ? 'To https://github.com/tester/demo.git\n   abc1234..def5678  main -> main\n' : '', exit: 0 }),
    };
  });
  await app.reload();
  await app.waitForSelector('body[data-ready="1"]');
};
test('a failed run after a push: the chip, what failed, and the fix from the log', async ({ app, request }) => {
  await request.post(MOCK + '/__ci', { data: { runs: [run('in_progress', null)] } });
  await shell(app);
  await app.fill('#input', `DOCALLS ${JSON.stringify([['shell', { command: 'git push' }]])}`);
  await app.click('#send-btn');
  await expect(app.locator('#ci-btn')).toHaveText('⏳ CI running', { timeout: 20000 });
  await app.waitForFunction(() => !document.body.classList.contains('streaming'));
  const chats = async () => (await (await request.get(MOCK + '/__requests')).json()).filter((r) => r.messages);
  await request.post(MOCK + '/__ci', { data: { runs: [run('completed', 'failure')], jobs: [{ id: 6, name: 'test', conclusion: 'failure', html_url: 'https://github.com/tester/demo/actions/runs/9/job/6', steps: [{ name: 'npm test', conclusion: 'failure' }] }], log: '2026-12-22T10:00:00.1Z TypeError: boom is not a function\n2026-12-22T10:00:00.2Z ##[error]Process completed with exit code 1.' } });
  await expect(app.locator('#ci-btn')).toHaveText('❌ CI failed', { timeout: 10000 });
  expect((await chats()).some((r) => JSON.stringify(r.messages).includes('boom is not'))).toBe(false); // offered, not sent
  await app.click('#ci-btn');
  await expect(app.locator('#ci-list')).toContainText('test – npm test');
  await app.locator('#ci-list summary').click();
  await expect(app.locator('#ci-list pre')).toContainText('TypeError: boom is not a function');
  await app.click('#ci-list .primary-btn');
  await expect(app.locator('.msg.user').last()).toContainText('GitHub Actions failed for tester/demo');
  await expect(app.locator('#ci-btn')).toBeHidden(); // being fixed
  await expect.poll(async () => (await chats()).some((r) => JSON.stringify(r.messages).includes('boom is not a function'))).toBe(true);
});

// decision 596: a chat that is not in the list was never looked at again
test('a push in a temporary chat is followed too', async ({ app, request }) => {
  await request.post(MOCK + '/__ci', { data: { runs: [run('completed', 'success')] } });
  await shell(app);
  await app.click('#menu-btn');
  await app.click('#drawer-temp');
  await app.fill('#input', `DOCALLS ${JSON.stringify([['shell', { command: 'git push' }]])}`);
  await app.click('#send-btn');
  await expect(app.locator('#ci-btn')).toHaveText('✅ CI passed', { timeout: 20000 });
});
