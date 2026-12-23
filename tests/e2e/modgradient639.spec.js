// Decision 639: a mod's gradient behind the chat, and the assistant told what is on screen.
import { test, expect, send } from './helpers.js';

const css = (app, sel, p = 'backgroundImage') => app.evaluate(([sel, p]) => getComputedStyle(document.querySelector(sel))[p], [sel, p]);
const add = (app, name) =>
  app.evaluate((name) => {
    document.querySelector('#open-mods').click();
    [...document.querySelectorAll('#mod-examples .menu-item')].find((x) => x.textContent.includes(name)).click();
    document.querySelector('#mi-go').click();
    document.querySelectorAll('.sheet.open [data-close]').forEach((x) => x.click());
  }, name);
const where = (app) => app.evaluate(() => document.querySelector('#mod-list')?.textContent || '');

test.describe('dark', () => {
  test.use({ appSettings: { prefs: { theme: 'dark', chatBg: 'gradient' } } });
  test('lies behind the chat, its bars and the box, in place of the app’s soft one; gone with the mod', async ({ app }) => {
    await send(app, 'hello');
    const soft = await css(app, '#messages');
    expect(soft).toContain('radial-gradient');
    await add(app, 'Dusk gradient');
    await expect.poll(() => css(app, '.main')).toContain('linear-gradient(170deg, rgb(58, 18, 54)');
    expect(await css(app, '#messages')).toBe('none');
    for (const s of ['.topbar', '.composer-wrap']) expect(await css(app, s, 'backgroundColor')).toBe('rgba(0, 0, 0, 0)');
    await app.evaluate(() => document.querySelector('#open-mods').click());
    expect(await where(app)).toContain('Gradient behind the chat in the dark look: #3a1236 → #1d1440 → #0c2140, 170°, exactly the colours asked for');
    await app.locator('#mod-list input[type=checkbox]').first().evaluate((x) => x.click());
    await expect.poll(() => css(app, '.main')).toBe('none');
    expect(await css(app, '#messages')).toBe(soft);
    expect(await css(app, '.topbar', 'backgroundColor')).not.toBe('rgba(0, 0, 0, 0)');
  });
});

test.describe('a photo behind the chat', () => {
  const px = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
  test.use({ appSettings: { prefs: { theme: 'light', chatBg: 'image', tools: true, checkWork: false }, bgImage: px } });
  test('covers it, the bars stay solid; the answer to the install says so', async ({ app, request }) => {
    await send(app, 'hello');
    const code = "mod.theme({ dark: { background: { colors: ['#ff0000', '#00ff00', '#0000ff'], angle: 90 } }, light: { bg: 'linear-gradient(red, blue)' } });";
    await app.fill('#input', `DOCALLS ${JSON.stringify([['save_mod', { id: 'rgb', name: 'RGB', version: '1.0.0', description: 'x', permissions: ['theme'], code }]])}`);
    await app.click('#send-btn');
    await expect(app.locator('#mi-go')).toBeVisible();
    await app.evaluate(() => document.querySelector('#mi-go').click());
    const answer = async () => {
      const all = (await (await request.get(`${globalThis.__MOCK}/__requests`)).json()).filter((r) => r.messages);
      return String(all.at(-1).messages.filter((m) => m.role === 'tool').at(-1)?.content || '');
    };
    await expect.poll(answer).toContain('Gradient behind the chat in the dark look');
    const said = await answer();
    for (const s of ['toned down to', 'light.bg is "linear-gradient(red, blue)"', 'A gradient goes beside it: background:', 'The app is in its light look now, and this mod has no colours for it', 'set for chats and roleplay in Settings › Appearance), it covers the gradient']) expect(said).toContain(s);
    expect(await css(app, '.main')).toBe('none');
    await app.evaluate(() => (document.documentElement.dataset.theme = 'dark'));
    expect(await css(app, '.main')).toContain('linear-gradient(90deg');
    expect(await css(app, '.topbar', 'backgroundColor')).toBe('rgb(11, 11, 12)');
  });
});
