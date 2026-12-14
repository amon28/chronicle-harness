import { test, expect, send, lastRequest, MOCK } from './helpers.js';

// decision 507: an OpenAI-compatible endpoint of your own is asked for its token counts and given the 🧠 level
const PV = (id, path) => ({ id, kind: 'openai', name: 'My PC', baseUrl: MOCK + path, apiKey: 'good', auth: 'bearer', via: 'native', models: '', context: 32768, tools: true, vision: false, enabled: true });
const pickModel = async (app, name) => {
  await app.click('#model-btn');
  await app.locator('#model-list .model-item', { hasText: name }).click();
};

test.describe('token counts', () => {
  test.use({ appSettings: { providers: [PV('pvL', '/localpc/v1')], model: 'pvL:local-pc' } });
  test('are asked for, and shown under the reply', async ({ app, request }) => {
    await pickModel(app, 'local-pc');
    await send(app, 'hello');
    expect((await lastRequest(request)).stream_options).toEqual({ include_usage: true });
    await expect(app.locator('#usage')).not.toHaveText('');
  });
  test('a server that refuses stream_options gets the request again without it, and not again', async ({ app, request }) => {
    await pickModel(app, 'local-pc');
    await send(app, 'NOSTREAMOPTS hello');
    await expect(app.locator('.msg.assistant').last()).not.toContainText('Unrecognized');
    await expect(app.locator('.msg-error')).toHaveCount(0);
    expect(await lastRequest(request)).not.toHaveProperty('stream_options');
    await send(app, 'NOSTREAMOPTS again');
    await expect(app.locator('.msg-error')).toHaveCount(0);
    expect(await lastRequest(request)).not.toHaveProperty('stream_options');
  });
});

test.describe('a reasoning model of your own', () => {
  test.use({ appSettings: { providers: [PV('pvR', '/reasonpc/v1')] } });
  test('offers 🧠 levels, and the one picked is sent', async ({ app, request }) => {
    await pickModel(app, 'think-pc');
    await app.click('#effort-btn');
    await expect(app.locator('#choose-list .menu-item > span:first-child')).toHaveText(['Default', 'Low', 'Medium', 'High']);
    await app.click('#choose-list .menu-item:has(> span:text-is("High"))');
    await send(app, 'think hard');
    const req = await lastRequest(request);
    expect(req.model).toBe('think-pc');
    expect(req.reasoning_effort).toBe('high');
  });
});

test.describe('the 👁 on a model row (decision 42, built in 507)', () => {
  test.use({ appSettings: { providers: [PV('pvL', '/localpc/v1')] } });
  test('says a model sees images when its list does not, and a second tap goes back to the list', async ({ app, request }) => {
    await app.click('#model-btn');
    const row = app.locator('#model-list .model-item', { hasText: 'local-pc' });
    const eye = row.locator('.vision-toggle');
    await expect(eye).toHaveAttribute('aria-pressed', 'false'); // the endpoint's Vision switch is off: not seeing images
    await expect(row.locator('.badge', { hasText: 'vision' })).toHaveCount(0);
    await eye.click();
    await expect(eye).toHaveAttribute('aria-pressed', 'true');
    await expect(eye).toHaveClass(/own/);
    await expect(row.locator('.badge', { hasText: 'vision' })).toHaveCount(1);
    await row.locator('.model-title').click(); // picked
    // a picture can be attached to it now (it was refused: "can't see images")
    await app.setInputFiles('#file-input', { name: 'p.png', mimeType: 'image/png', buffer: Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64') });
    await app.fill('#input', 'look');
    await app.click('#send-btn');
    await app.waitForFunction(() => !document.body.classList.contains('streaming'), null, { timeout: 15000 });
    const parts = (await lastRequest(request)).messages.at(-1).content;
    expect(Array.isArray(parts) && parts.some((p) => p.type === 'image_url')).toBe(true);
    await app.click('#model-btn');
    await eye.click();
    await expect(eye).toHaveAttribute('aria-pressed', 'false');
    await expect(eye).not.toHaveClass(/own/);
  });
});
