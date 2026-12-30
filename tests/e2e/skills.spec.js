import { test, expect, send } from './helpers.js';

const skill = { id: 'sk2_t', name: 'meeting-notes', description: 'Notes from meetings. Use after a meeting.', instructions: 'Write decisions first, then actions.', files: {}, enabled: true, createdAt: 1, updatedAt: 1 };
test.use({ appSettings: { prefs: { tools: false }, agentSkills: [skill] } });

test.describe('with tools on', () => {
test.use({ appSettings: { prefs: { tools: true }, agentSkills: [skill] } });
test('the assistant sees installed skills and can load one with use_skill', async ({ app, request }) => {
  await send(app, 'USESKILL summarize the meeting');
  await expect(app.locator('.tool-card', { hasText: 'Used skill' })).toBeVisible();
  const reqs = (await (await request.get(`${globalThis.__MOCK}/__requests`)).json()).filter((r) => r.messages);
  expect(reqs[0].messages[0].content).toContain('meeting-notes: Notes from meetings');
  expect(JSON.stringify(reqs.at(-1).messages)).toContain('Write decisions first, then actions.'); // the skill text went back to the model
});
});

test('Skills screen: create, edit, import and delete', async ({ app }) => {
  await app.click('#menu-btn');
  await app.click('#open-settings');
  await app.click('.set-item[data-page="tools"]');
  await app.click('#open-askills');
  await expect(app.locator('#askill-list .skill-item')).toHaveCount(4); // the built-in mods guide, harness guide and playbook + the seeded one
  await app.click('#askill-new');
  await app.fill('#askill-name', 'Weekly Report');
  await app.fill('#askill-desc', 'Weekly status. Use on Fridays.');
  await app.fill('#askill-ins', '1. Gather\n2. Write');
  await app.click('#askill-create');
  await expect(app.locator('#askill-list .skill-item')).toHaveCount(5);
  await expect(app.locator('#askill-list')).toContainText('weekly-report');
  await app.setInputFiles('#askill-file', { name: 'tidy.zip', mimeType: 'application/zip', buffer: Buffer.from('not a zip') });
  await app.setInputFiles('#askill-file', { name: 'SKILL.md', mimeType: 'text/markdown', buffer: Buffer.from('---\nname: pdf-forms\ndescription: Fill PDF forms\n---\nDo the thing') });
  await expect(app.locator('#askill-list')).toContainText('pdf-forms');
  const item = app.locator('#askill-list .skill-item', { hasText: 'weekly-report' });
  await item.locator('summary').click();
  await item.locator('input.field').fill('Weekly status, updated.');
  await item.locator('button:has-text("Save")').click();
  await expect(app.locator('#askill-list')).toContainText('Weekly status, updated.');
  app.once('dialog', (d) => d.accept());
  await app.locator('#askill-list .skill-item', { hasText: 'weekly-report' }).locator('summary').click();
  await app.locator('#askill-list .skill-item', { hasText: 'weekly-report' }).locator('button:has-text("Delete")').click();
  await expect(app.locator('#askill-list .skill-item')).toHaveCount(5);
});

test('the Skill Creator persona starts a chat with tools on', async ({ app }) => {
  await app.click('#menu-btn');
  await app.click('#open-settings');
  await app.click('.set-item[data-page="tools"]');
  await app.click('#open-askills');
  await app.click('#askill-make');
  await expect(app.locator('#persona-name-btn')).toContainText('Skill Creator');
  await expect(app.locator('#tools-btn')).toHaveText(/\d+ tools/); // tools are on for this persona although they're off by default
});

test.describe('skill files', () => {
  const withFiles = { ...skill, id: 'sk2_f', name: 'ink-style', files: { 'style.md': '# Style\nSoft light.', 'fixes.md': 'Hands: fix fingers.' } };
  test.use({ appSettings: { prefs: { tools: false }, agentSkills: [withFiles] } });
  test('a skill file opens to read and edit; rename, add and delete (decision 491)', async ({ app }) => {
    await app.click('#menu-btn');
    await app.click('#open-settings');
    await app.click('.set-item[data-page="tools"]');
    await app.click('#open-askills');
    const item = app.locator('#askill-list .skill-item', { hasText: 'ink-style' });
    await item.locator('summary').click();
    await expect(item.locator('.skill-file')).toHaveText(['📄 style.md', '📄 fixes.md']);
    await item.locator('.skill-file', { hasText: 'style.md' }).click();
    await expect(item.locator('.skill-file-text')).toHaveValue('# Style\nSoft light.');
    await expect(item.locator('.skill-file.active')).toHaveText('📄 style.md');
    await item.locator('.skill-file-text').fill('# Style\nHard rim light.');
    await item.locator('.skill-file-save').click();
    await expect(app.locator('#toast')).toContainText('Saved style.md');
    // renamed: the list follows, the old name is gone
    await item.locator('.skill-file-name').fill('notes/style.md');
    await item.locator('.skill-file-save').click();
    await expect(item.locator('.skill-file')).toHaveText(['📄 notes/style.md', '📄 fixes.md']);
    // a name already used is refused
    await item.locator('.skill-file-name').fill('fixes.md');
    await item.locator('.skill-file-save').click();
    await expect(app.locator('#toast')).toContainText('already has a file called fixes.md');
    await item.locator('.skill-file-name').fill('notes/style.md'); // (else it is kept as typed – decision 744)
    await item.locator('.skill-file-close').click();
    await expect(item.locator('.skill-file-editor')).toHaveCount(0);
    // a new file
    await item.locator('.skill-file-new').click();
    await expect(item.locator('.skill-file-del')).toBeHidden();
    await item.locator('.skill-file-name').fill('poses.md');
    await item.locator('.skill-file-text').fill('Sitting, standing.');
    await item.locator('.skill-file-save').click();
    await expect(item.locator('.skill-file')).toHaveText(['📄 notes/style.md', '📄 fixes.md', '📄 poses.md']);
    // delete one
    await item.locator('.skill-file', { hasText: 'fixes.md' }).click();
    app.once('dialog', (d) => d.accept());
    await item.locator('.skill-file-del').click();
    await expect(item.locator('.skill-file')).toHaveText(['📄 notes/style.md', '📄 poses.md']);
    // drawn again from the saved skill: the edits are there
    await app.evaluate(() => document.querySelector('#askills-sheet [data-close]')?.click());
    await app.click('#open-askills');
    await item.locator('summary').click();
    await expect(item.locator('.skill-file')).toHaveText(['📄 notes/style.md', '📄 poses.md']);
    await item.locator('.skill-file', { hasText: 'style.md' }).click();
    await expect(item.locator('.skill-file-text')).toHaveValue('# Style\nHard rim light.');
  });
});

test.describe('an edited copy of an older guide', () => {
  const old = { id: 'sk2_m', name: 'chronicle-mods', description: 'Mods', instructions: 'Mods cannot change the screens. My rule.', files: {}, enabled: true, source: 'builtin', builtinHash: 'older', createdAt: 1, updatedAt: 90000 };
  test.use({ appSettings: { prefs: { tools: false }, agentSkills: [old], seenBuiltinSkills: ['chronicle-mods'] } });
  test('is kept and marked; one button takes the app’s new text', async ({ app }) => {
    app.on('dialog', (d) => d.accept().catch(() => {}));
    await app.evaluate(() => document.querySelector('#open-askills').click());
    const item = app.locator('#askill-list .skill-item', { hasText: 'chronicle-mods' });
    await expect(item.locator('.skill-newer')).toHaveText('Your edited copy – the app has a newer text');
    await expect(app.locator('.skill-newer')).toHaveCount(1);
    await item.locator('summary').first().click();
    await expect(item.locator('textarea').first()).toHaveValue(/My rule\./);
    await item.locator('button', { hasText: "Use the app's new text" }).click();
    await expect(app.locator('.skill-newer')).toHaveCount(0);
    await item.locator('summary').first().click();
    await expect(item.locator('textarea').first()).toHaveValue(/mod\.guard/);
  });
});
