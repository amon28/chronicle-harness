// Decision 713: mods, settings and look, tested again (docs/audit/12-mods-settings-look.md).
import { test, expect, send } from './helpers.js';

const install = (app, m, code) =>
  app.evaluate(
    async ({ m, code }) => {
      const p = globalThis.__ocmMods.confirmInstall({ manifest: { version: '1.0.0', permissions: [], ...m }, code, source: 'file' });
      document.querySelector('#mi-go').click();
      return p;
    },
    { m, code },
  );
const line = (o) => `data: ${JSON.stringify(o)}\n\n`;
const answer = (text) => ({ status: 200, contentType: 'text/event-stream', body: line({ choices: [{ delta: { content: text } }] }) + line({ choices: [{ delta: {}, finish_reason: 'stop' }] }) + 'data: [DONE]\n\n' });

test.describe('a mod that starts while a reply is written', () => {
  test('its button is under the messages before it, and its code block is drawn there', async ({ app }) => {
    let hold = null;
    await app.route('**/chat/completions', async (route) => {
      if ((route.request().postData() || '').includes('second question')) await new Promise((r) => (hold = r));
      await route.fulfill(answer('Here it is:\n\n```dice\n2d6\n```'));
    });
    await send(app, 'first question');
    await app.fill('#input', 'second question');
    await app.click('#send-btn');
    await expect.poll(() => !!hold).toBe(true);
    await install(app, { id: 'dice', name: 'Dice', permissions: ['buttons', 'chat', 'blocks'] }, `mod.button({ name: 'keep', label: 'Keep', place: 'message', run: () => null }); mod.block({ name: 'dice', render: (t) => 'rolled ' + t });`);
    hold();
    await expect(app.locator('body.streaming')).toHaveCount(0);
    await expect(app.locator('.msg.assistant').last().locator('.mod-act')).toHaveCount(1);
    await expect(app.locator('.msg.assistant').first().locator('.mod-act')).toHaveCount(1);
    await expect(app.locator('.msg.assistant').first().locator('.mod-block')).toHaveCount(1);
  });
  test('one switched off meanwhile leaves no button that does nothing', async ({ app }) => {
    let hold = null;
    await app.route('**/chat/completions', async (route) => {
      if ((route.request().postData() || '').includes('second question')) await new Promise((r) => (hold = r));
      await route.fulfill(answer('Fine.'));
    });
    await install(app, { id: 'dice', name: 'Dice', permissions: ['buttons', 'chat'] }, `mod.button({ name: 'keep', label: 'Keep', place: 'message', run: () => null });`);
    await send(app, 'first question');
    await expect(app.locator('.mod-act')).toHaveCount(2);
    await app.fill('#input', 'second question');
    await app.click('#send-btn');
    await expect.poll(() => !!hold).toBe(true);
    await app.evaluate(() => globalThis.__ocmMods.modHost.stopOne('dice'));
    hold();
    await expect(app.locator('body.streaming')).toHaveCount(0);
    await expect(app.locator('.mod-act')).toHaveCount(0);
  });
});

test('a mod’s button that is at work is not pressed twice because the mod shows a status', async ({ app }) => {
  await install(app, { id: 'busy', name: 'Busy', permissions: ['buttons'] }, `let n = 0; mod.button({ name: 'go', label: 'Go', run: async () => { mod.status('run ' + ++n); await new Promise((r) => setTimeout(r, 1500)); } });`);
  const b = app.locator('#mod-chips .mod-btn');
  await b.click();
  await expect(app.locator('#mod-chips')).toContainText('run 1');
  await b.click({ force: true });
  await app.waitForTimeout(300);
  await expect(app.locator('#mod-chips')).toContainText('run 1');
});
test('a mod’s button can be tapped while its status goes on changing', async ({ app }) => {
  await install(app, { id: 'tick', name: 'Tick', permissions: ['buttons'] }, `let n = 0; setInterval(() => mod.status('t ' + n++), 50); mod.button({ name: 'go', label: 'Go', run: () => ({ insert: 'pressed' }) });`);
  await expect(app.locator('#mod-chips')).toContainText('t ');
  const at = await app.locator('#mod-chips .mod-btn').boundingBox();
  await app.mouse.move(at.x + at.width / 2, at.y + at.height / 2);
  await app.mouse.down();
  await app.waitForTimeout(150); // a finger's tap
  await app.mouse.up();
  await expect(app.locator('#input')).toHaveValue('pressed');
});

test('the settings search finds the speed switches, and goes to the one you tap', async ({ app }) => {
  await app.evaluate(() => document.querySelector('#open-settings').click());
  await app.evaluate(() => document.querySelector('#set-back').click());
  for (let i = 0; i < 2; i++) {
    await app.fill('#set-search', 'files in memory');
    const r = app.locator('#set-results .set-result', { hasText: 'Keep at most about 100 MB of the chats’ files in memory' });
    await expect(r).toHaveCount(1);
    await r.click();
    await expect(app.locator('#speed-list .set-flash')).toHaveCount(1);
    await expect(app.locator('[data-speed="files-by-size"]')).toBeInViewport();
    await app.click('#set-back');
  }
});

test('changed mod code is not thrown away by ✕ or a tap outside without a question', async ({ app }) => {
  await install(app, { id: 'edt', name: 'Edt' }, 'mod.log(1)');
  await app.evaluate(() => document.querySelector('#open-mods').click());
  await app.locator('#mod-list .skill-item summary').click();
  const sheet = app.locator('#mod-detail-sheet');
  const code = app.locator('#mod-detail-code');
  const ask = app.locator('#choose-sheet.open, #confirm-sheet.open').filter({ hasText: 'Discard your changes?' });
  await app.getByText('</> Source & logs').click();
  // only looked at: it closes
  await sheet.locator('[data-close]').click();
  await expect(sheet).not.toHaveClass(/open/);
  await app.getByText('</> Source & logs').click();
  await code.fill('mod.log(2); // twenty lines of mine');
  for (const leave of [() => sheet.locator('[data-close]').click(), () => sheet.click({ position: { x: 5, y: 5 } })]) {
    await leave();
    await expect(ask).toBeVisible();
    await ask.getByText('Keep editing').click();
    await expect(sheet).toHaveClass(/open/);
    await expect(code).toHaveValue(/twenty lines of mine/);
  }
  // installed, also when it does not start: nothing to lose, nothing asked
  await code.fill('/*! @mod { "id": "edt", "name": "Edt", "version": "1.0.1", "permissions": [] } */\nmod.nothere(); // twenty lines of mine');
  await app.click('#mod-detail-save');
  await app.click('#mi-go');
  await expect(app.locator('#toast')).toContainText('failed to start');
  await sheet.locator('[data-close]').click();
  await expect(sheet).not.toHaveClass(/open/);
});

test.describe('while a mod’s command or hook is at work', () => {
  const slow = (app, code = `({ insert: 'made by the mod' })`) =>
    install(app, { id: 'slow', name: 'Slow', permissions: ['commands'] }, `mod.command({ name: 'slow', run: async () => { mod.log('ran'); await new Promise((r) => setTimeout(r, 2500)); return ${code}; } });`);
  const runs = (app) => app.evaluate(() => globalThis.__ocmMods.modHost.instance('slow').logs.length);
  const other = async (app) => {
    await app.click('#menu-btn');
    await app.locator('.conv-item', { hasText: 'other chat' }).first().click();
    await expect(app.locator('.msg.user').first()).toContainText('other chat');
  };
  const two = async (app) => {
    await send(app, 'other chat');
    await app.click('#menu-btn');
    await app.click('#drawer-new');
    await send(app, 'this chat');
  };
  test('another chat’s box is left alone, Send works there, and what the mod made waits in its own chat', async ({ app }) => {
    await two(app);
    await slow(app);
    await app.fill('#input', '/slow');
    await app.click('#send-btn');
    await expect.poll(() => runs(app)).toBe(1);
    await other(app);
    await app.fill('#input', 'a question here');
    await app.click('#send-btn');
    await expect(app.locator('.msg.user').last()).toContainText('a question here', { timeout: 1500 });
    await app.fill('#input', 'half a sentence');
    await app.waitForTimeout(3000);
    await expect(app.locator('#input')).toHaveValue('half a sentence');
    await app.click('#menu-btn');
    await app.locator('.conv-item', { hasText: 'this chat' }).first().click();
    await expect(app.locator('.msg.user').first()).toContainText('this chat');
    await expect(app.locator('#input')).toHaveValue('made by the mod');
  });
  test('what you type meanwhile stays, and a second tap does not run it again', async ({ app }) => {
    await send(app, 'this chat');
    await slow(app);
    await app.fill('#input', '/slow');
    await app.click('#send-btn');
    await expect.poll(() => runs(app)).toBe(1);
    await app.click('#send-btn');
    await app.fill('#input', 'my next words');
    await app.waitForTimeout(3000);
    expect(await runs(app)).toBe(1);
    await expect(app.locator('#input')).toHaveValue('my next words made by the mod');
  });
  test('undisturbed, it does as before: its text in the box, or sent', async ({ app }) => {
    await send(app, 'this chat');
    await slow(app);
    await app.fill('#input', '/slow');
    await app.click('#send-btn');
    await expect(app.locator('#input')).toHaveValue('made by the mod', { timeout: 5000 });
    await slow(app, `({ insert: 'sent by the mod', send: true })`);
    await app.fill('#input', '/slow');
    await app.click('#send-btn');
    await expect(app.locator('.msg.user').last()).toContainText('sent by the mod', { timeout: 5000 });
    await expect(app.locator('#input')).toHaveValue('');
  });
  test('words typed after Send, while a mod reads the message, are not wiped', async ({ app }) => {
    await install(app, { id: 'read', name: 'Read', permissions: ['chat'] }, `mod.on('userMessage', async (t) => { await new Promise((r) => setTimeout(r, 1500)); return t + ' (read)'; });`);
    await app.fill('#input', 'first');
    await app.click('#send-btn');
    await app.locator('#input').press('End');
    await app.locator('#input').pressSequentially(' and second');
    await expect(app.locator('.msg.user').last()).toContainText('first (read)', { timeout: 5000 });
    await expect(app.locator('#input')).toHaveValue('and second');
    // …nor new words in the place of the old ones
    await expect(app.locator('body')).not.toHaveClass(/streaming/);
    await app.fill('#input', 'third');
    await app.click('#send-btn');
    await app.fill('#input', 'something else');
    await expect(app.locator('.msg.user').last()).toContainText('third (read)', { timeout: 5000 });
    await expect(app.locator('#input')).toHaveValue('something else');
  });
});
