import { test, expect, send, MOCK } from './helpers.js';

// Decision 627: long runs that go on by themselves – a short rate limit, a connection lost in the middle of a step – and
// a prompt whose start stays the same from step to step.
const PV = { id: 'pvL', kind: 'openai', name: 'My PC', baseUrl: MOCK + '/localpc/v1', apiKey: 'good', auth: 'bearer', via: 'native', models: '', context: 32768, tools: true, vision: false, enabled: true };
const asked = async (request) => (await (await request.get(MOCK + '/__requests')).json()).filter((r) => r.messages);
test.beforeEach(({ page }) => page.addInitScript(() => (globalThis.__ocmRetryMs = [60, 60])));

test.describe('a short rate limit', () => {
  test.use({ appSettings: { providers: [PV], model: 'pvL:local-pc', prefs: { fallbackModel: 'kimi-k3' } } });
  const pick = async (app) => {
    await app.click('#model-btn');
    await app.locator('#model-list .model-item', { hasText: 'local-pc' }).click();
  };
  test('is waited for with the seconds counted down, then the reply comes', async ({ app }) => {
    await pick(app);
    await app.fill('#input', 'SHORTLIMIT hello');
    await app.click('#send-btn');
    const reply = app.locator('.msg.assistant').last();
    await expect(reply).toContainText(/is at its rate limit – going on by itself in [23] s/, { timeout: 15000 });
    await expect(reply).toContainText('going on by itself in 1 s');
    await expect(app.locator('body')).not.toHaveClass(/streaming/, { timeout: 15000 });
    await expect(reply.locator('.msg-error')).toHaveCount(0);
    await expect(reply).not.toContainText('instead of');
  });
  test('■ ends the wait', async ({ app }) => {
    await pick(app);
    await app.fill('#input', 'SHORTLIMIT hello');
    await app.click('#send-btn');
    await expect(app.locator('.msg.assistant').last()).toContainText('going on by itself', { timeout: 15000 });
    await app.waitForTimeout(400); // a tap in the same moment as Send is not Stop (decision 709)
    await app.click('#send-btn');
    await expect(app.locator('body')).not.toHaveClass(/streaming/, { timeout: 1500 });
  });
  test('still limited after three waits: the fallback model answers', async ({ app }) => {
    await pick(app);
    await app.fill('#input', 'SHORTLIMIT ALWAYS hello');
    await app.click('#send-btn');
    const reply = app.locator('.msg.assistant').last();
    await expect(reply.locator('.msg-model')).toContainText('instead of', { timeout: 25000 });
    await expect(reply.locator('.msg-error')).toHaveCount(0);
  });
});

test.describe('an agent at work', () => {
  test.use({ appSettings: { prefs: { tools: true, agentMode: 'auto', checkWork: false } } });
  test('a connection lost in the middle of a step: that step is asked for again', async ({ app, request }) => {
    await send(app, 'CUTSTEP write the files');
    const reply = app.locator('.msg.assistant').last();
    await expect(reply).toContainText('Finished after 1 result.', { timeout: 20000 });
    await expect(reply).not.toContainText('Half a sentence');
    await expect(reply.locator('.msg-error')).toHaveCount(0);
    expect(await asked(request)).toHaveLength(3); // the first step, the one that was cut, the same again
  });
  test('lost every time: the error is said, and what had come is still there', async ({ app }) => {
    await send(app, 'CUTSTEP ALWAYS write the files');
    const reply = app.locator('.msg.assistant').last();
    await expect(reply.locator('.msg-error')).toBeVisible({ timeout: 20000 });
    await expect(reply).toContainText('Half a sentence that');
  });
  test('the start of the prompt is the same at every step of a goal', async ({ app, request }) => {
    await send(app, 'GOALSTEPS make them');
    await expect(app.locator('.msg.assistant').last()).toContainText('GOALSTEPS over.', { timeout: 30000 });
    const sys = (await asked(request)).map((r) => r.messages[0].content);
    expect(sys[1]).toContain('## Goal (open)');
    expect(sys[2]).toBe(sys[1]);
    expect(sys[3]).toBe(sys[1]); // …also after the first file was written
  });
});
