// Decisions 636 and 637: the ready-made mods for developers in the app, and what takes the most space in the context.
import { test, expect, send, lastRequest } from './helpers.js';

const example = (app, name) =>
  app.evaluate((name) => {
    document.querySelector('#open-mods').click();
    [...document.querySelectorAll('#mod-examples .menu-item')].find((x) => x.textContent.includes(name)).click();
    document.querySelector('#mi-go').click();
    document.querySelectorAll('.sheet.open [data-close]').forEach((x) => x.click());
  }, name);
const tools = (req) => req.messages.filter((m) => m.role === 'tool').map((m) => String(m.content));
const calls = (list) => 'DOCALLS ' + JSON.stringify(list);

test.describe('context', () => {
  test.use({ appSettings: { prefs: { tools: true, checkWork: false } } });

  test('the biggest pieces first; one sent short and in full again; a tap goes there; a message left out', async ({ app, request }) => {
    const text = Array.from({ length: 700 }, (_, i) => `row ${i} of the table`).join('\n');
    await send(app, calls([['write_file', { path: 'big.txt', content: text }], ['read_file', { path: 'big.txt' }]]));
    await send(app, 'hello there');
    const whole = JSON.stringify(await lastRequest(request)).length;
    await app.click('#ctx-btn');
    const rows = app.locator('#ctx-big .ctx-item');
    await expect(app.locator('#ctx-big h3')).toHaveText('Takes the most space');
    const read = rows.filter({ hasText: 'Read file · big.txt' });
    await expect(rows.first()).toContainText('big.txt');
    await read.locator('button', { hasText: 'Shorten' }).click();
    await expect(app.locator('#toast')).toContainText(/About \d(\.\d+)?K tokens less from your next message on/);
    await expect(read.locator('button', { hasText: 'In full' })).toBeVisible();
    await app.evaluate(() => document.querySelector('#ctx-sheet [data-close]').click());
    await send(app, 'and now?');
    const req = await lastRequest(request);
    expect(JSON.stringify(req).length).toBeLessThan(whole - 8000);
    expect(tools(req)[1]).toContain('older tool result trimmed');
    expect(tools(req)[1]).toContain('row 0 of the table');
    expect(JSON.stringify(req.messages)).toContain('row 650 of the table'); // the write next to it is as it was
    // in full again
    await app.click('#ctx-btn');
    await read.locator('button', { hasText: 'In full' }).click();
    await expect(read.locator('button', { hasText: 'Shorten' })).toBeVisible();
    await expect(app.locator('.ctx-tools summary')).toHaveText(/^Tools: \d+, ~[\d.]+K with every message$/);
    await app.locator('.ctx-tools summary').click();
    await expect(app.locator('.ctx-tools')).toContainText(/The app’s own tools \(\d+\)/);
    // to the message
    await read.locator('.ctx-go').click();
    await expect(app.locator('#ctx-sheet')).not.toHaveClass(/open/);
    await expect(app.locator('.msg.flash')).toHaveAttribute('data-mi', '1');
    await send(app, 'last one');
    expect(tools(await lastRequest(request))[1]).toContain('row 400 of the table');
  });

  test('a long message can be left out, and comes back', async ({ app, request }) => {
    await send(app, `keep this in mind: ${'word '.repeat(900)}`);
    await send(app, 'ok');
    await app.click('#ctx-btn');
    const row = app.locator('#ctx-big .ctx-item', { hasText: 'You: keep this in mind' });
    await row.locator('button', { hasText: 'Leave out' }).click();
    await expect(row).toHaveCount(0);
    await expect(app.locator('#ctx-rows')).toContainText('1 message hidden from the AI');
    await app.evaluate(() => document.querySelector('#ctx-sheet [data-close]').click());
    await send(app, 'go on');
    expect(JSON.stringify((await lastRequest(request)).messages)).not.toContain('keep this in mind');
  });
});

test.describe('ready-made for developers', () => {
  test.use({ appSettings: { prefs: { tools: true, checkWork: false } } });
  test('Read before edit: a file written here may be changed, also in a fork; one never read is refused', async ({ app, request }) => {
    await example(app, 'Read before edit');
    await expect(app.locator('#toast')).toContainText('Read before edit is running');
    const edit = ['edit_file', { path: 'a.txt', old_text: 'one', new_text: 'two' }];
    await send(app, calls([['write_file', { path: 'a.txt', content: 'one\n' }], edit]));
    expect(tools(await lastRequest(request)).at(-1)).not.toContain('Blocked');
    await app.click('#chat-more-btn');
    await app.click('#cm-fork');
    await expect(app.locator('#toast')).toContainText(/fork/i);
    await send(app, calls([['edit_file', { path: 'a.txt', old_text: 'two', new_text: 'three' }], ['edit_file', { path: 'b.txt', old_text: 'x', new_text: 'y' }]]));
    const [first, second] = tools(await lastRequest(request)).slice(-2);
    expect(first).not.toContain('Blocked'); // the fork took along what was read
    expect(second).toContain('Blocked by a mod – Read before edit: read b.txt first (read_file)');
  });
});
