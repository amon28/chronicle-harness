import { test, expect, send, lastRequest } from './helpers.js';

test.use({ appSettings: { prefs: { tools: true } } });

test('a persona\'s toolset: only its tool groups are sent', async ({ app, request }) => {
  await app.click('#menu-btn');
  await app.click('#open-personas');
  await app.click('#persona-list .persona-item:has-text("Assistant")');
  await app.click('#pe-tools-box summary');
  await app.click('#pe-toolset-presets [data-preset="research"]'); // web + files + helpers
  await expect(app.locator('#pe-tools-sum')).toContainText('3 of');
  await app.click('#pe-save');
  await app.evaluate(() => document.querySelectorAll('.sheet.open [data-close]').forEach((x) => x.click()));
  await send(app, 'hello');
  const names = (await lastRequest(request)).tools.map((t) => t.function.name);
  expect(names).toContain('web_search');
  expect(names).toContain('read_file');
  expect(names).not.toContain('run_python');
  expect(names).not.toContain('search_chats');
});

test('single tools: a light persona keeps one tool of a group that is off, and loses one that is always there', async ({ app, request }) => {
  await app.click('#menu-btn');
  await app.click('#open-personas');
  await app.click('#persona-list .persona-item:has-text("Assistant")');
  await app.click('#pe-tools-box summary');
  await app.click('#pe-toolset-presets [data-preset="none"]');
  // the Autonomy group is off: give it search_chats alone
  const auto = app.locator('#pe-toolset .toolset-tools[data-group="autonomy"]');
  await auto.locator('summary').click();
  await expect(auto.locator('summary')).toContainText('0 of');
  await auto.locator('input[data-tool="search_chats"]').check();
  await expect(auto.locator('summary')).toContainText('1 of');
  await expect(auto.locator('summary')).toContainText('given one by one');
  // memory is in every chat: take it away
  const base = app.locator('#pe-toolset .toolset-tools[data-group="base"]');
  await base.locator('summary').click();
  await base.locator('input[data-tool="memory"]').uncheck();
  await expect(app.locator('#pe-tools-sum')).toContainText('+1 −1 single');
  await app.click('#pe-save');
  await app.evaluate(() => document.querySelectorAll('.sheet.open [data-close]').forEach((x) => x.click()));
  await send(app, 'hello');
  const names = (await lastRequest(request)).tools.map((t) => t.function.name);
  expect(names).toContain('search_chats');
  expect(names).not.toContain('read_chat'); // only the one given, not its whole group
  expect(names).not.toContain('memory');
  expect(names).not.toContain('web_search');
  // the editor shows it again as it was saved
  await app.click('#menu-btn');
  await app.click('#open-personas');
  await app.click('#persona-list .persona-item:has-text("Assistant")');
  await app.click('#pe-tools-box summary');
  await expect(app.locator('#pe-tools-sum')).toContainText('+1 −1 single');
});

test('tool kits: save the tools as a kit, give it to another persona, change the kit and both follow (decision 453)', async ({ app, request }) => {
  const editor = async (name) => {
    await app.click('#menu-btn');
    await app.click('#open-personas');
    await app.click(`#persona-list .persona-item:has-text("${name}")`);
    await app.evaluate(() => (document.querySelector('#pe-tools-box').open = true)); // it stays as it was left
  };
  await editor('Assistant');
  await app.click('#pe-toolset-presets [data-preset="research"]'); // web + files + helpers
  await app.click('#pe-kit-save');
  await app.fill('#text-input', 'reader');
  await app.click('#text-ok');
  await expect(app.locator('#pe-tools-sum')).toContainText('🧰 reader');
  await expect(app.locator('#pe-kits input[type=checkbox]')).toBeChecked();
  await expect(app.locator('#pe-toolset input[type=checkbox]').first()).toBeDisabled(); // the kit decides
  await app.click('#pe-save');
  await app.evaluate(() => document.querySelectorAll('.sheet.open [data-close]').forEach((x) => x.click()));
  await send(app, 'hello');
  let names = (await lastRequest(request)).tools.map((t) => t.function.name);
  expect(names).toContain('web_search');
  expect(names).not.toContain('run_python');
  // change the kit: python too
  await editor('Assistant');
  await app.click('#pe-kit-more');
  await app.locator('#choose-list .menu-item', { hasText: 'reader' }).click();
  await app.locator('#choose-list .menu-item', { hasText: 'Change its tools' }).click();
  await expect(app.locator('#pe-kits input[type=checkbox]')).not.toBeChecked();
  await app.locator('#pe-toolset .toolset-group > label.toggle:has-text("🐍 Python") input').check();
  await app.click('#pe-kit-save');
  await expect(app.locator('#text-input')).toHaveValue('reader'); // the kit's name, from "Change its tools"
  await app.click('#text-ok');
  await app.locator('#choose-list .menu-item', { hasText: 'Replace' }).click();
  await expect(app.locator('#pe-tools-sum')).toContainText('🧰 reader');
  await app.click('#pe-save');
  await app.evaluate(() => document.querySelectorAll('.sheet.open [data-close]').forEach((x) => x.click()));
  await send(app, 'again');
  names = (await lastRequest(request)).tools.map((t) => t.function.name);
  expect(names).toContain('run_python');
  expect(names).toContain('web_search');
  // another persona: tick the kit instead of picking its tools
  await editor('Tutor');
  await app.locator('#pe-kits label:has-text("reader") input').check();
  await expect(app.locator('#pe-tools-sum')).toContainText('🧰 reader');
  await expect(app.locator('#pe-kits-note')).toContainText('From reader');
  await app.click('#pe-save');
  await app.evaluate(() => document.querySelectorAll('.sheet.open [data-close]').forEach((x) => x.click()));
  await app.click('#persona-name-btn');
  await app.click('#chat-persona-current button:has-text("Change")');
  await app.check('#chat-persona-all').catch(() => {});
  await app.click('#chat-persona-list .persona-item:has-text("Tutor")');
  await app.evaluate(() => document.querySelectorAll('.sheet.open [data-close]').forEach((x) => x.click()));
  await send(app, 'teach me');
  names = (await lastRequest(request)).tools.map((t) => t.function.name);
  expect(names).toContain('run_python');
  expect(names).not.toContain('search_chats'); // autonomy is not in the kit
});
