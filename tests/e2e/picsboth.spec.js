import { test, expect, send } from './helpers.js';
import { IMAGE_MODELS, fileName } from '../../src/ondevice.js';

// Outfits (753) and how often pictures come (754) together: a picture that was held back must not change the clothes, and
// the line about the clothes goes along only when a picture can come.
const model = IMAGE_MODELS.find((m) => m.id === 'sd-anythingv5');
const PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
const fakes = ({ files, png }) => {
  const nothing = async () => ({ remove() {} });
  globalThis.__ocmModelStore = {
    device: async () => ({ totalMem: 12 * 1024 ** 3, availMem: 6 * 1024 ** 3, abi: 'arm64-v8a', soc: 'other', freeBytes: 80 * 1024 ** 3, opencl: true }),
    addListener: nothing,
    list: async () => ({ models: files }),
    temp: async () => ({ bytes: 0, items: [] }),
    cancel: async () => {},
  };
  globalThis.__asked = [];
  globalThis.__ocmLocalDream = {
    addListener: nothing,
    status: async () => ({ running: false, model: '' }),
    stop: async () => {},
    cancel: async () => {},
    listLoras: async () => ({ loras: [] }),
    generate: async (o) => (globalThis.__asked.push(o.prompt), { png, width: o.width, height: o.height, seed: 1, ms: 5, backend: 'cpu' }),
  };
};
const MARA = { id: 'c_mara', name: 'Mara', rp: true, cardMode: true, prompt: '', look: { words: '1girl, black hair', outfits: [{ name: 'School uniform', words: 'white blouse, navy skirt', when: 'at school' }, { name: 'Swimsuit', words: 'red one-piece swimsuit', when: 'at the beach' }] }, card: { name: 'Mara', description: 'Mara keeps the lighthouse.', first_mes: '*Mara looks up.* "Hello."' } };
const settings = (every) => ({ personas: [MARA], prefs: { rpPics: 'auto', rpPicEvery: every, mode: 'rp', tools: false }, ondevice: { installed: { [model.id]: { at: 1, bytes: model.size } }, image: { model: model.id } } });
const asked = [];
let reply = '';
const ready = async (app) => {
  asked.length = 0;
  await app.route('**/chat/completions', async (r) => {
    asked.push(JSON.stringify(r.request().postDataJSON().messages.slice(1)));
    const ev = (d) => `data: ${JSON.stringify(d)}\n\n`;
    await r.fulfill({ status: 200, contentType: 'text/event-stream', headers: { 'access-control-allow-origin': '*' }, body: ev({ id: 'x', choices: [{ index: 0, delta: { role: 'assistant', content: reply } }] }) + ev({ id: 'x', choices: [{ index: 0, delta: {}, finish_reason: 'stop' }] }) + 'data: [DONE]\n\n' });
  });
  await app.addInitScript(fakes, { files: [{ name: fileName(model), bytes: model.size, folder: true }], png: PNG });
  await app.reload();
  await app.waitForSelector('body[data-ready="1"]');
  await app.click('.persona-pick:has-text("Mara")');
  await app.click('#cv-chat');
};
const say = async (app, text, answer) => {
  reply = answer;
  const n = await app.locator('.msg.assistant').count();
  await send(app, text);
  await expect(app.locator('.msg.assistant')).toHaveCount(n + 1);
  await expect(app.locator('.streaming-msg')).toHaveCount(0);
  return asked.at(-1);
};
const drawn = (app) => app.evaluate(() => globalThis.__asked);
const CLOTHES = /School uniform/;

test.describe('about every 3 replies', () => {
  test.use({ appSettings: settings('3') });
  test('a picture before its turn is held back and changes no clothes; the one that is due has the outfit', async ({ app }) => {
    await ready(app);
    const one = await say(app, 'We walk.', '*They walk.*\n\n![the beach](imagine: Mara {swimsuit} at the sea)\n\n"Nice."');
    const two = await say(app, 'And on.', '*And on.*');
    expect(one).not.toMatch(CLOTHES);
    expect(two).not.toMatch(CLOTHES);
    expect(await drawn(app)).toEqual([]);
    const three = await say(app, 'We are there.', '*There.*\n\n![the class](imagine: Mara in the classroom)');
    expect(three).toMatch(CLOTHES);
    expect(three).toMatch(/A picture is due/);
    expect(three).not.toMatch(/now \\*"Swimsuit/);
    await expect.poll(() => drawn(app)).toHaveLength(1);
    expect((await drawn(app))[0]).toContain('white blouse');
    expect((await drawn(app))[0]).not.toContain('swimsuit');
  });
});

test.describe('only when I ask', () => {
  test.use({ appSettings: settings('ask') });
  test('the clothes go along with the request, and the outfit of the photo stays', async ({ app }) => {
    await ready(app);
    expect(await say(app, 'We walk.', '*They walk.*')).not.toMatch(CLOTHES);
    expect(await say(app, 'Send me a photo from the beach', '*Mara smiles.*\n\n![me](imagine: photo: Mara {swimsuit} at the sea)')).toMatch(CLOTHES);
    await expect.poll(() => drawn(app)).toHaveLength(1);
    expect((await drawn(app))[0]).toContain('red one-piece swimsuit');
    expect(await say(app, 'Thanks.', '"Sure."')).not.toMatch(CLOTHES);
    const again = await say(app, 'Send me another photo', '![me](imagine: photo: Mara at the pier)');
    expect(again).toMatch(/now .{0,3}Swimsuit/);
    await expect.poll(() => drawn(app)).toHaveLength(2);
    expect((await drawn(app))[1]).toContain('red one-piece swimsuit');
    expect((await drawn(app))[1]).not.toContain('white blouse');
  });
});
