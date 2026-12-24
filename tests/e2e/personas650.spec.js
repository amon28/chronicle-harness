import { test, expect, send, lastRequest } from './helpers.js';
import { fileURLToPath } from 'node:url';
import { BUILTIN_PERSONAS } from '../../src/personas.js';

// Decision 650 (the audit of every feature): personas, memories, skills. Each of these failed before it.
const card = fileURLToPath(new URL('./fixtures/seraphina.png', import.meta.url));
const builtins = BUILTIN_PERSONAS.map((p) => ({ ...p, builtin: true }));
const closeAll = (app) => app.evaluate(() => document.querySelectorAll('.sheet.open [data-close]').forEach((x) => x.click()));
/** The next model request waits until release() is called. */
async function holdModel(app) {
  let release;
  const gate = new Promise((r) => (release = r));
  let asked = 0;
  await app.route(/chat\/completions/, async (route) => {
    asked++;
    await gate;
    await route.continue().catch(() => {});
  });
  return { release, asked: () => asked };
}

test('a memory added for a roleplay character in the Memory sheet is sent with that character', async ({ app, request }) => {
  await app.click('#menu-btn');
  await app.click('#open-personas');
  await app.setInputFiles('#card-file', card);
  await expect(app.locator('#persona-list .persona-title', { hasText: 'Seraphina' })).toBeVisible();
  await closeAll(app);
  await app.click('#menu-btn');
  await app.click('#open-memory');
  const id = await app.locator('#mem-new-scope option', { hasText: 'Seraphina' }).getAttribute('value');
  await app.selectOption('#mem-new-scope', id);
  await app.fill('#mem-new', 'Alex is afraid of deep water');
  await app.click('#mem-add');
  await expect(app.locator('.mem-item')).toContainText('afraid of deep water');
  await closeAll(app);
  await app.click('.persona-pick:has-text("Seraphina")');
  await app.click('#cv-chat');
  await send(app, 'Shall we swim in the deep water?');
  expect(JSON.stringify((await lastRequest(request)).messages)).toContain('afraid of deep water');
});

const two = [
  { id: 'p_ann', name: 'Ann', description: '', avatar: { emoji: '⚓', bg: '#64748b' }, prompt: 'Ann', cardMode: true, card: { name: 'Ann', description: 'ANN is a sailor.' } },
  { id: 'p_bea', name: 'Bea', description: '', avatar: { emoji: '🍞', bg: '#64748b' }, prompt: 'Bea', cardMode: true, card: { name: 'Bea', description: 'BEA is a baker.' } },
];
const chatTwo = [
  { id: 'p_one', name: 'One', avatar: { emoji: '1', bg: '#64748b' }, prompt: 'ONE prompt.' },
  { id: 'p_two', name: 'Two', avatar: { emoji: '2', bg: '#64748b' }, prompt: 'TWO prompt.' },
];
const openEditor = async (app, name, tab) => {
  await app.evaluate(() => document.querySelector('#open-personas').click());
  await app.click(`#persona-tabs [data-ptab="${tab}"]`);
  await app.locator('#persona-list .persona-item', { hasText: name }).click();
  await expect(app.locator('#pe-name')).toHaveValue(name);
};

test.describe('the editor and a late answer', () => {
  test.use({ appSettings: { personas: [...builtins, ...two, ...chatTwo] } });

  test('an AI rewrite of one character does not land in another one opened meanwhile', async ({ app }) => {
    const held = await holdModel(app);
    await openEditor(app, 'Ann', 'rp');
    await app.click('#ai-edit > summary');
    await app.fill('#ai-inst', 'Make it warmer');
    await app.click('#ai-run');
    await expect.poll(held.asked).toBe(1);
    await closeAll(app);
    await openEditor(app, 'Bea', 'rp');
    held.release();
    await expect(app.locator('#ai-run')).toBeEnabled();
    await expect(app.locator('#pc-desc')).toHaveValue('BEA is a baker.');
  });

  test('Undo of an AI rewrite is not offered in another character', async ({ app }) => {
    await openEditor(app, 'Ann', 'rp');
    await app.click('#ai-edit > summary');
    await app.fill('#ai-inst', 'Make it warmer');
    await app.click('#ai-run');
    await expect(app.locator('#ai-undo')).toBeVisible();
    await app.click('#pe-save');
    await openEditor(app, 'Bea', 'rp');
    await expect(app.locator('#ai-undo')).toBeHidden();
  });

  test('✨ Generate started for one persona does not write into another one opened meanwhile', async ({ app }) => {
    const held = await holdModel(app);
    await openEditor(app, 'One', 'chat');
    await app.fill('#pe-gen-input', 'a pirate cook');
    await app.click('#pe-generate');
    await expect.poll(held.asked).toBe(1);
    await closeAll(app);
    const discard = app.getByRole('button', { name: 'Discard' });
    if (await discard.isVisible().catch(() => false)) await discard.click();
    await openEditor(app, 'Two', 'chat');
    await expect(app.locator('#pe-prompt')).toHaveValue('TWO prompt.');
    held.release();
    await expect(app.locator('#pe-generate')).toHaveText('✨ Generate');
    await expect(app.locator('#pe-prompt')).toHaveValue('TWO prompt.');
  });
});

const fact = (id, text, conv, at) => ({ id, text, scope: 'narrator', conv, source: 'learned', createdAt: at, updatedAt: at });
test.describe('tidy up', () => {
  test.use({ appSettings: { memories: [fact('m_a1', 'I saw Alex drink tea.', 'c_one', Date.now() - 3000), fact('m_b1', 'Alex offered me tea.', 'c_two', Date.now() - 2000), fact('m_c1', 'Alex has a map.', 'c_one', Date.now() - 1000)] } });
  test('Tidy up does not merge the memories of two different roleplays', async ({ app }) => {
    await app.click('#menu-btn');
    await app.click('#open-memory');
    await app.selectOption('#mem-filter', 'narrator');
    await app.click('#mem-tidy');
    // either nothing to tidy, or after applying each roleplay still has its own tea memory
    await expect(app.locator('#tidy-sheet.open, #mem-shorten-status:has-text("Nothing to tidy")')).toHaveCount(1);
    if (await app.locator('#tidy-sheet.open').count()) await app.click('#tidy-apply');
    await expect(app.locator('.mem-item')).toHaveCount(3);
  });
});

const skill = (name, instructions) => ({ id: 'sk2_' + name, name, description: `About ${name}.`, instructions, files: {}, enabled: true, source: 'user', createdAt: 1, updatedAt: 1 });
test.describe('skills screen', () => {
  test.use({ appSettings: { agentSkills: [skill('meeting-notes', 'MY OWN careful steps.'), skill('other-one', 'Other.')] } });
  const open = async (app) => app.evaluate(() => document.querySelector('#open-askills').click());
  const item = (app, name) => app.locator('#askill-list .skill-item', { has: app.locator('.slash-cmd', { hasText: name }) });

  test('importing a skill with the name of one of yours does not replace it without asking', async ({ app }) => {
    await open(app);
    await app.setInputFiles('#askill-file', { name: 'SKILL.md', mimeType: 'text/markdown', buffer: Buffer.from('---\nname: meeting-notes\ndescription: Someone else\n---\nSOMEONE ELSE steps.') });
    await app.waitForTimeout(800);
    await expect(item(app, 'meeting-notes').locator('textarea').first()).toHaveValue('MY OWN careful steps.');
  });

  test('switching one skill off keeps what you typed, not saved yet, in another', async ({ app }) => {
    await open(app);
    await item(app, 'meeting-notes').locator('summary .skill-about').click();
    await item(app, 'meeting-notes').locator('textarea').first().fill('A long rewrite, not saved yet.');
    await item(app, 'other-one').locator('summary input[type=checkbox]').click();
    await expect(item(app, 'meeting-notes').locator('textarea').first()).toHaveValue('A long rewrite, not saved yet.');
  });
});

test.describe('your own personas', () => {
  test.use({ appSettings: { userPersonas: [{ id: 'up_a', label: 'Alex v2', name: 'Alex', description: 'Pages of backstory I wrote.' }, { id: 'up_b', name: 'Mara', description: '' }], defaultUserPersonaId: 'up_a' } });
  test('Delete on your own persona asks first', async ({ app }) => {
    await app.click('#persona-name-btn');
    await app.click('#chat-me-manage');
    await app.locator('#me-list .persona-item').first().click();
    let asked = false;
    app.on('dialog', (d) => ((asked = true), d.dismiss()));
    await app.click('#me-delete');
    await app.waitForTimeout(500);
    const sheet = await app.getByText(/Delete .*Alex v2/).first().isVisible().catch(() => false);
    expect(asked || sheet).toBe(true);
  });
});

test.describe('earlier versions', () => {
  test.use({ appSettings: { personas: [...builtins, { id: 'p_one', name: 'One', avatar: { emoji: '1', bg: '#64748b' }, prompt: 'The FIRST plain prompt.' }] } });
  test('restoring a version from before "character-card fields" brings its text back', async ({ app }) => {
    await openEditor(app, 'One', 'chat');
    await app.click('#pe-to-card');
    await app.fill('#pc-desc', 'A rewritten description.');
    await app.click('#pe-save');
    await openEditor(app, 'One', 'rp');
    await app.click('#pe-history');
    await app.locator('#history-list button', { hasText: 'Restore into the editor' }).click();
    await app.click('#pe-save');
    await openEditor(app, 'One', 'rp');
    await expect(app.locator('#pc-desc')).toHaveValue(/The FIRST plain prompt/);
  });
});

test('a card whose name is only spaces is not imported as a nameless character', async ({ app }) => {
  await app.click('#menu-btn');
  await app.click('#open-personas');
  await app.setInputFiles('#card-file', { name: 'blank.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify({ name: '   ', description: 'x' })) });
  await app.waitForTimeout(800);
  await expect(app.locator('#persona-list .persona-title').filter({ hasText: /^( · default)?$/ })).toHaveCount(0);
});
