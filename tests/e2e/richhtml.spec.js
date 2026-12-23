import { test, expect, send } from './helpers.js';

test('HTML-styled replies keep their styling, but cannot run code or restyle the app', async ({ app }) => {
  await send(app, 'RICHHTML please');
  const rich = app.locator('.msg.assistant .rich-html').last();
  await expect(rich.locator('span.t')).toHaveText('Styled');
  expect(await rich.locator('span.t').evaluate((e) => getComputedStyle(e).fontWeight)).toBe('700'); // its own <style>, scoped
  expect(await rich.evaluate((e) => getComputedStyle(e).position)).not.toBe('fixed');
  expect(await app.evaluate(() => getComputedStyle(document.body).backgroundColor)).not.toBe('rgb(255, 0, 0)'); // "body {…}" did not leak out
  await expect(rich.locator('script')).toHaveCount(0);
  expect(await app.evaluate(() => globalThis.__pwned)).toBeUndefined();
});

test('chats and roleplays have their own background setting', async ({ app }) => {
  await app.click('#menu-btn');
  await app.click('#open-settings');
  await app.click('.set-item[data-page="look"]');
  await app.selectOption('#pref-bg', 'dots');
  await app.selectOption('#pref-bg-rp', 'gradient');
  await app.evaluate(() => document.querySelectorAll('.sheet.open [data-close]').forEach((x) => x.click()));
  await send(app, 'hello'); // a chat with an assistant
  await expect(app.locator('#messages')).toHaveClass(/bg-dots/);
  await expect(app.locator('#messages')).not.toHaveClass(/bg-gradient/);
});

test('typing ```md and pressing Enter turns the field into a code box with a free line below', async ({ app }) => {
  await app.fill('#input', '```md');
  await app.press('#input', 'Enter');
  await expect(app.locator('#input')).toHaveValue('```md\n\n```\n');
  await app.keyboard.type('# Title');
  await expect(app.locator('#input')).toHaveValue('```md\n# Title\n```\n');
  await expect(app.locator('#input')).toHaveClass(/in-code/);
  await expect(app.locator('#compose-preview')).toContainText('code · md');
  // the line below the closing fence is free for normal text
  await app.locator('#compose-preview button', { hasText: 'Done' }).click(); // steps out below the box
  await expect(app.locator('#input')).not.toHaveClass(/in-code/);
  await app.keyboard.type('and then I write more');
  await expect(app.locator('#input')).toHaveValue('```md\n# Title\n```\nand then I write more');
});

test('``` behind a word: only its own lines are a box, while you type and once it is sent (decision 623)', async ({ app }) => {
  const look = () => app.evaluate(() => (({ fontFamily, fontSize, backgroundColor }) => ({ fontFamily, fontSize, backgroundColor }))(getComputedStyle(document.querySelector('#input'))));
  await app.click('#input');
  await app.keyboard.type('look at this');
  const before = await look();
  await app.keyboard.type(' ```js');
  await app.keyboard.press('Enter');
  await expect(app.locator('#input')).toHaveValue('look at this\n```js\n\n```\n');
  await app.keyboard.type('foo();');
  await app.keyboard.press('Enter'); // in a box: the next line of the code, it does not send
  await app.keyboard.type('bar();');
  expect(await look()).toEqual(before); // the words before it look as they did
  await expect(app.locator('#input-tint .tint-box')).toHaveText('```js\nfoo();\nbar();\n```');
  // the tint lies exactly behind the box's four lines: below the first line, above the free last one
  const at = await app.evaluate(() => {
    const i = document.querySelector('#input').getBoundingClientRect();
    const b = document.querySelector('.tint-box').getBoundingClientRect();
    const line = parseFloat(getComputedStyle(document.querySelector('#input')).lineHeight) || (i.height - 16) / 6;
    return { top: (b.top - i.top - 8) / line, lines: b.height / line };
  });
  expect(at.top).toBeCloseTo(1, 1);
  expect(at.lines).toBeCloseTo(4, 1);
  await app.locator('#compose-preview button', { hasText: 'Done' }).click();
  await app.keyboard.type('what is wrong?');
  await app.click('#send-btn');
  const mine = app.locator('.msg.user').last();
  await expect(mine.locator('.code-wrap')).toHaveCount(1);
  await expect(mine.locator('.code-wrap pre')).toHaveText('foo();\nbar();');
  await expect(mine.locator('p').first()).toHaveText('look at this');
  await expect(mine.locator('p').last()).toHaveText('what is wrong?');
  await expect(app.locator('#input-tint')).toBeHidden();
});

test('``` around words in the line, over a selection, and from the 📎 menu (decision 623)', async ({ app }) => {
  await app.fill('#input', 'say ```hello world``` twice');
  await expect(app.locator('#input-tint .tint-part')).toHaveText('```hello world```');
  await app.click('#send-btn');
  const mine = app.locator('.msg.user').last();
  await expect(mine.locator('.code-wrap pre')).toHaveText('hello world'); // no word is taken for a language
  await expect(mine).toContainText('say');
  await expect(mine).toContainText('twice');
  await app.waitForFunction(() => !document.body.classList.contains('streaming'));

  await app.fill('#input', 'run foo() now');
  await app.evaluate(() => document.querySelector('#input').setSelectionRange(4, 9));
  await app.keyboard.type('```');
  await expect(app.locator('#input')).toHaveValue('run ```foo()``` now');

  await app.fill('#input', 'run foo() now');
  await app.evaluate(() => document.querySelector('#input').setSelectionRange(4, 9));
  await app.click('#attach-btn');
  await app.click('#cmp-code');
  await expect(app.locator('#input')).toHaveValue('run\n```\nfoo()\n```\nnow');
  await app.fill('#input', '');
  await app.click('#attach-btn');
  await app.click('#cmp-code');
  await expect(app.locator('#input')).toHaveValue('```\n\n```\n');
  await app.keyboard.press('Backspace');
  await expect(app.locator('#input')).toHaveValue('');
});
