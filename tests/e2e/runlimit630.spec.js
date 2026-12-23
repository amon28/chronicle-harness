import { test, expect, MOCK, lastRequest } from './helpers.js';

// The most one reply may use: it writes where things stand and pauses (decision 630). BIGUSE: 300,100 tokens a step.
const finished = (app) => app.waitForFunction(() => !document.body.classList.contains('streaming'), null, { timeout: 30000 });
const ask = async (app, text) => {
  await app.fill('#input', text);
  await app.click('#send-btn');
};
const steps = async (request) => (await (await request.get(MOCK + '/__requests')).json()).filter((r) => r.messages && r.tools?.length).length;

test.describe('a limit of one million tokens', () => {
  test.use({ appSettings: { prefs: { tools: true, agentMode: 'auto', runLimitM: 1, maxSteps: 12 } } });

  test('it pauses with where things stand; Continue goes on with a new allowance and keeps your draft', async ({ app, request }) => {
    await ask(app, 'STEPLIMIT BIGUSE list files');
    const reply = app.locator('.msg.assistant').last();
    await expect(reply.locator('.paused-row')).toContainText('Your limit for one reply', { timeout: 20000 });
    await expect(reply).toContainText('Paused: this reply used 1.2M tokens (limit 1M).');
    await expect(reply).toContainText('WRAPPED (with tools, tool turns)');
    expect(await steps(request)).toBe(5); // four steps and the last words
    await app.fill('#input', 'my draft');
    await reply.locator('.paused-row button', { hasText: 'Continue' }).click();
    await expect(app.locator('.msg.user').last()).toContainText('continue');
    await expect.poll(() => steps(request), { timeout: 15000 }).toBe(10);
    await finished(app);
    await expect(app.locator('.paused-row')).toHaveCount(1); // the new one's: the first one's is gone
    await expect(app.locator('#input')).toHaveValue('my draft');
    expect(JSON.stringify((await lastRequest(request)).messages.at(-1))).toContain('the most the user set for one reply');
  });

  test('the limit is set in Usage, reached from the paused reply', async ({ app }) => {
    await ask(app, 'STEPLIMIT BIGUSE list files');
    await app.locator('.paused-row .link-btn').click({ timeout: 20000 });
    await expect(app.locator('#uh-run-m')).toHaveValue('1');
    await app.fill('#uh-run-m', '0');
    await app.locator('#uh-run-m').dispatchEvent('change');
    await app.click('#usage-sheet [data-close]');
    await ask(app, 'STEPLIMIT BIGUSE list files');
    await expect(app.locator('.msg.assistant').last()).toContainText('Stopped after 12 tool steps', { timeout: 30000 });
    await expect(app.locator('.paused-row')).toHaveCount(0);
  });
});

test.describe('no limit set', () => {
  test.use({ appSettings: { prefs: { tools: true, agentMode: 'auto', maxSteps: 5 } } });
  test('only the step limit stops it', async ({ app }) => {
    await ask(app, 'STEPLIMIT BIGUSE list files');
    await expect(app.locator('.msg.assistant').last()).toContainText('Stopped after 5 tool steps', { timeout: 20000 });
    await expect(app.locator('.paused-row')).toHaveCount(0);
  });
});
