import { test, expect, send, lastRequest } from './helpers.js';

// The prompt inspector's cache check does not read whole pictures. What is sent is whole all the same.
const picture = async (app) => ({
  name: 'noise.png',
  mimeType: 'image/png',
  buffer: Buffer.from(
    await app.evaluate(() => {
      const c = Object.assign(document.createElement('canvas'), { width: 300, height: 200 });
      const x = c.getContext('2d');
      const d = x.createImageData(300, 200);
      for (let i = 0; i < d.data.length; i++) d.data[i] = i % 4 === 3 ? 255 : Math.random() * 256;
      x.putImageData(d, 0, 0);
      return c.toDataURL('image/png').split(',')[1];
    }),
    'base64',
  ),
});

test.use({ appSettings: { visionOverride: { 'glm-5.3': true } } });
test('a chat with a picture: the inspector’s cache line and the whole picture sent', async ({ app, request }) => {
  await app.setInputFiles('#photo-input', await picture(app));
  await expect(app.locator('#attachments img')).toHaveCount(1);
  await send(app, 'look at this');
  await send(app, 'and now?');
  const urls = (await lastRequest(request)).messages.flatMap((m) => (Array.isArray(m.content) ? m.content : [])).filter((p) => p.type === 'image_url').map((p) => p.image_url.url);
  expect(urls).toHaveLength(1);
  expect(urls[0].length).toBeGreaterThan(20000);
  await app.click('#chat-more-btn');
  await app.click('#cm-more');
  await app.click('#cm-inspect');
  await expect(app.locator('#insp-meta')).toContainText('Cache: this request starts like the one before');
});
