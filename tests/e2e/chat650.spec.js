// Decision 650 (audit of every feature): the chat screen.
import { test, expect, send } from './helpers.js';

const more = (loc) => loc.getByRole('button', { name: 'More' }).click();
const editMine = (page, n) => page.locator('.msg.user').nth(n).getByRole('button', { name: /edit/i }).click();
const userTexts = (page) => page.locator('.msg.user .user-text');
async function command(page, text) {
  await page.fill('#input', text);
  await page.click('#send-btn');
}

test('an edit still goes to the message you edit after an earlier one is deleted', async ({ app: page }) => {
  for (const t of ['alpha', 'bravo', 'charlie']) await send(page, t);
  await editMine(page, 1);
  page.on('dialog', (d) => d.accept());
  await more(page.locator('.msg.assistant').nth(0));
  await page.click('#mm-delete');
  await more(page.locator('.msg.user').nth(0));
  await page.click('#mm-delete');
  await page.locator('#choose-list button').nth(1).click(); // only this message
  await send(page, 'bravo edited');
  await expect(userTexts(page)).toHaveText(['bravo edited']);
});

test('a late correction is not offered in another message’s menu', async ({ app: page }) => {
  await send(page, 'first');
  await send(page, 'second');
  let release;
  const gate = new Promise((r) => (release = r));
  await page.route('**/chat/completions', async (route) => {
    if (/CORRECTIONMARK/.test(route.request().postData() || '')) await gate;
    await route.continue();
  });
  await more(page.locator('.msg.assistant').nth(0));
  await page.click('#mm-correct');
  await page.fill('#mm-correct-text', 'CORRECTIONMARK change the first');
  await page.click('#mm-correct-go');
  await page.locator('#msg-menu [data-close]').first().click();
  await more(page.locator('.msg.assistant').nth(1));
  await page.click('#mm-correct');
  const answered = page.waitForResponse((r) => /CORRECTIONMARK/.test(r.request().postData() || ''));
  release();
  await answered;
  await page.waitForTimeout(500);
  await expect(page.locator('#mm-correct-result')).toBeHidden();
});

test('Cancel of an edit gives back the message you were typing', async ({ app: page }) => {
  await send(page, 'first message');
  await page.fill('#input', 'a long half typed draft');
  await editMine(page, 0);
  await page.click('#edit-cancel');
  await expect(page.locator('#input')).toHaveValue('a long half typed draft');
});

test('leaving a chat during an edit does not turn the old message into a new draft', async ({ app: page }) => {
  await send(page, 'first message');
  await editMine(page, 0);
  await page.click('#menu-btn');
  await page.click('#drawer-new');
  await page.click('#menu-btn');
  await page.locator('#conv-list').getByText('first message').first().click();
  await expect(page.locator('#messages .msg.user')).toHaveCount(1);
  // either the edit is still on (with its bar), or the box is empty – never the old words as a new message
  await expect(page.locator('#edit-bar')).toBeVisible();
  await expect(page.locator('#input')).toHaveValue('first message');
  await send(page, 'first message, again');
  await expect(page.locator('#messages .msg.user')).toHaveCount(1);
});

test.describe(() => {
  test.use({ appSettings: { prefs: { tools: true } } });
  test('Enter on a fully typed /fix picks /fix, not /best', async ({ app: page }) => {
    await page.locator('#input').pressSequentially('/fix');
    await page.locator('#input').press('Enter');
    await expect(page.locator('#input')).not.toHaveValue(/^\/best/);
  });
});

test('“Write my next message” does not throw away what you typed', async ({ app: page }) => {
  await send(page, 'hello');
  await page.fill('#input', 'my own careful draft');
  await page.click('#attach-btn');
  await page.click('#cmp-impersonate');
  await page.waitForFunction(() => !document.body.classList.contains('streaming') && document.querySelector('#input').value !== '');
  await page.waitForTimeout(500);
  await expect(page.locator('#input')).toHaveValue(/^my own careful draft\n\n\S/);
  // asked again: the line it wrote makes room for the new one, your words stay
  const once = await page.locator('#input').inputValue();
  await page.click('#attach-btn');
  await page.click('#cmp-impersonate');
  await page.waitForFunction(() => !document.body.classList.contains('streaming') && document.querySelector('#input').value.length > 24);
  await page.waitForTimeout(500);
  expect((await page.locator('#input').inputValue()).split('\n\n')).toHaveLength(once.split('\n\n').length);
});

test('/btw with nothing to ask about keeps the question', async ({ app: page }) => {
  await command(page, '/btw what is a monad?');
  await expect(page.locator('#input')).toHaveValue(/what is a monad/);
});

test('/council while a reply runs keeps the question', async ({ app: page }) => {
  let release;
  const gate = new Promise((r) => (release = r));
  await page.route('**/chat/completions', async (route) => {
    await gate;
    await route.continue();
  });
  await command(page, 'hello');
  await expect(page.locator('body')).toHaveClass(/streaming/);
  await page.fill('#input', '/council tabs or spaces?');
  await page.click('#send-btn');
  await page.waitForTimeout(300);
  const box = await page.locator('#input').inputValue();
  const queued = await page.locator('#queue-bar').innerText();
  release();
  expect(box + queued).toContain('tabs or spaces');
});

test('a snippet cannot silently take the name of an app command', async ({ app: page }) => {
  await page.evaluate(() => document.querySelector('#settings-snippets').click());
  await page.click('#snip-new');
  await page.fill('#snip-cmd', 'recap');
  await page.fill('#snip-text', 'Recap this text: {{text}}');
  await page.click('#snip-save');
  await expect(page.locator('#snip-editor')).toBeVisible(); // refused, so it can be renamed
});

test('“Take this one” does not add an attempt to the chat a second time', async ({ app: page }) => {
  await page.click('#tools-btn');
  await page.locator('#tools-switch').check();
  await page.locator('#tools-menu [data-close]').first().click();
  await send(page, 'hello');
  await command(page, '/best 2 say something');
  await page.locator('#choose-list button').first().click();
  await expect(page.locator('#tries-bar')).toContainText(/Try 2: ✓/, { timeout: 30_000 });
  const take = async () => {
    await page.locator('#tries-bar').getByText('Compare').click();
    await page.locator('.try-take').first().click();
    await page.waitForSelector('#choose-sheet.open'); // "And the attempts’ own chats?"
    await page.locator('#choose-sheet [data-close]').first().click();
    await page.waitForTimeout(300);
  };
  await take();
  const n = await page.locator('#messages .msg').count();
  // it can still be looked at, not taken again
  if (await page.locator('#tries-bar').getByText('Compare').isVisible()) {
    await page.locator('#tries-bar').getByText('Compare').click();
    await expect(page.locator('.try-take')).toHaveCount(0);
  }
  await expect(page.locator('#messages .msg')).toHaveCount(n);
});

test('two taps on a reply’s Edit do not break anything', async ({ app: page }) => {
  await send(page, 'hi there');
  await page.locator('.msg.assistant').first().getByRole('button', { name: 'Edit' }).evaluate((b) => {
    b.click();
    b.click();
  });
  await expect(page.locator('.edit-box')).toHaveCount(1); // and no page error (checked by the fixture)
});
