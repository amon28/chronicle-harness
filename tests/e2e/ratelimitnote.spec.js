import { test, expect, MOCK } from './helpers.js';

// Decision 503 (owner: "HTTP 429 – rate_limit_error: Rate limit exceeded (minute window). Retry after 26s. / You hit an
// OpenCode Go usage limit … – not using opencode go model"): a custom endpoint's own limit is named as its own.
const PV = { id: 'pvL', kind: 'openai', name: 'My PC', baseUrl: MOCK + '/localpc/v1', apiKey: 'good', auth: 'bearer', via: 'native', models: '', context: 32768, tools: true, vision: false, enabled: true };

test.describe('a custom endpoint', () => {
  test.use({ appSettings: { providers: [PV] } });
  test("its rate limit is its own, not OpenCode Go's", async ({ app }) => {
    await app.click('#model-btn');
    await app.locator('#model-list .model-item', { hasText: 'local-pc' }).click();
    await app.fill('#input', 'MINUTELIMIT hello');
    await app.click('#send-btn');
    const err = app.locator('.msg.assistant').last().locator('.msg-error');
    await expect(err).toContainText('My PC is limiting how often it can be asked', { timeout: 15000 });
    await expect(err).toContainText('Tap Retry in about 5 min');
    await expect(err).not.toContainText('OpenCode Go usage limit');
    await expect(app.locator('.msg-resume')).toHaveCount(0); // no resume planned at Go's reset
  });
  // decision 504: the other notes that named OpenCode Go for every provider
  test("a busy endpoint is not said to be OpenCode Go's limit", async ({ app }) => {
    await app.click('#model-btn');
    await app.locator('#model-list .model-item', { hasText: 'local-pc' }).click();
    await app.fill('#input', 'OVERLOAD429 ALWAYS hello');
    await app.click('#send-btn');
    const err = app.locator('.msg.assistant').last().locator('.msg-error');
    await expect(err).toContainText('The provider is busy right now. Tap Retry', { timeout: 30000 });
    await expect(err).not.toContainText('OpenCode Go');
  });
});

test.describe('no OpenCode Go key, an endpoint of your own', () => {
  test.use({ appSettings: { apiKey: '', providers: [PV], model: 'pvL:local-pc' } });
  test('the start screen does not ask for an OpenCode Go key', async ({ app }) => {
    await expect(app.locator('.empty-name')).toBeVisible({ timeout: 15000 });
    await expect(app.locator('.empty')).not.toContainText('OpenCode Go API key');
  });
});

test.describe('nothing to chat with', () => {
  test.use({ appSettings: { apiKey: '' } });
  test('the start screen says what can be added', async ({ app }) => {
    await expect(app.locator('.empty')).toContainText('Add an OpenCode Go API key, your own endpoint, an on-device model, Claude Code, Antigravity or Codex');
  });
});

test("a busy OpenCode Go model's note still says it is not the Go limit", async ({ app }) => {
  await app.fill('#input', 'OVERLOAD429 ALWAYS hello');
  await app.click('#send-btn');
  await expect(app.locator('.msg.assistant').last().locator('.msg-error')).toContainText('this is not your OpenCode Go limit', { timeout: 30000 });
});

test("an OpenCode Go model's limit is still Go's", async ({ app }) => {
  await app.fill('#input', 'LIMITME hello');
  await app.click('#send-btn');
  await expect(app.locator('.msg.assistant').last().locator('.msg-error')).toContainText('You hit an OpenCode Go usage limit');
});
