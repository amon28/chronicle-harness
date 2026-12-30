// Decision 716: personas, memories and skills, looked at again: two things that write the same text at once. Each of
// these failed before it.
import { test, expect, send, closeSheets, MOCK } from './helpers.js';
import { strToU8, zipSync } from 'fflate';
import { BUILTIN_PERSONAS } from '../../src/personas.js';

const headers = { 'access-control-allow-origin': '*', 'content-type': 'text/event-stream' };
const sse = (delta) => ({ status: 200, headers, body: [{ choices: [{ delta }] }, { choices: [{ delta: {}, finish_reason: delta.tool_calls ? 'tool_calls' : 'stop' }] }].map((x) => `data: ${JSON.stringify(x)}\n\n`).join('') + 'data: [DONE]\n\n' });
const json = (o) => sse({ content: JSON.stringify(o) });
const call = (name, args) => sse({ tool_calls: [{ index: 0, id: 'c' + Date.now(), type: 'function', function: { name, arguments: JSON.stringify(args) } }] });
const LEARN = 'Keep your own long-term memory';
const NOTES = 'personal memory of past chats';
const idle = (app) => app.waitForFunction(() => !document.body.classList.contains('streaming'));
/** Requests whose text has `mark` wait: answer(i, response) lets the i-th go. */
async function hold(app, mark) {
  const held = [];
  await app.route(`${MOCK}/**`, async (route) => {
    let body = '';
    try {
      body = JSON.stringify(route.request().postDataJSON()?.messages || '');
    } catch {}
    if (!body.includes(mark)) return route.fallback();
    held.push({ route, body });
  });
  return { held, count: () => held.length, answer: (i, r) => held[i].route.fulfill(r) };
}
const settings = (app) =>
  app.evaluate(
    () =>
      new Promise((res) => {
        const q = indexedDB.open('chronicle');
        q.onsuccess = () => {
          const g = q.result.transaction('kv').objectStore('kv').get('settings');
          g.onsuccess = () => res(g.result || {});
        };
      }),
  );
const texts = async (app) => ((await settings(app)).memories || []).map((m) => m.text);
const mem = (id, text, more = {}) => ({ id, text, scope: 'general', source: 'learned', createdAt: 1e12, updatedAt: 1e12, ...more });
const openMemory = async (app) => {
  await app.click('#menu-btn');
  await app.click('#open-memory');
};
const editTo = async (app, was, text) => {
  await app.locator('.mem-item', { hasText: was }).locator('[aria-label="Edit memory"]').click();
  await app.locator('.mem-item textarea').fill(text);
  await app.locator('.mem-item button', { hasText: 'Save' }).click();
};

test.describe('while the app learns', () => {
  test.use({ appSettings: { memories: [mem('m1', 'Alex has a cat, Mia.')], prefs: { learn: true, useMemory: true, episodes: false, learnEvery: 1 } } });

  test('a memory you change meanwhile stays as you wrote it', async ({ app }) => {
    const h = await hold(app, LEARN);
    await send(app, 'Please remember that Mia is five years old');
    await expect.poll(h.count).toBe(1);
    await openMemory(app);
    await editTo(app, 'Mia', 'Alex has a dog, Rex.');
    await h.answer(0, json({ add: [], update: [{ id: 'm1', text: 'Alex has a cat, Mia, five years old.' }], remove: [] }));
    await expect.poll(h.count).toBe(2); // asked again, with what is there now
    expect(h.held[1].body).toContain('Alex has a dog, Rex.');
    await h.answer(1, json({ add: ['Alex once had a cat.'], update: [], remove: [] }));
    await expect.poll(() => texts(app)).toEqual(['Alex has a dog, Rex.', 'Alex once had a cat.']);
  });

  test('only who should know it changed by you: the text it learned meanwhile stays', async ({ app }) => {
    const h = await hold(app, LEARN);
    await send(app, 'Please remember that Mia is five years old');
    await expect.poll(h.count).toBe(1);
    await openMemory(app);
    await app.locator('.mem-item', { hasText: 'Mia' }).locator('[aria-label="Edit memory"]').click();
    await h.answer(0, json({ add: [], update: [{ id: 'm1', text: 'Alex has a cat, Mia, five years old.' }], remove: [] }));
    await expect.poll(() => texts(app)).toEqual(['Alex has a cat, Mia, five years old.']);
    await app.selectOption('.mem-item select', 'global');
    await app.locator('.mem-item button', { hasText: 'Save' }).click();
    await expect.poll(async () => (await settings(app)).memories.map((m) => [m.scope, m.text])).toEqual([['global', 'Alex has a cat, Mia, five years old.']]);
  });

  test('a memory you delete meanwhile stays deleted, and the model is not asked again', async ({ app }) => {
    const h = await hold(app, LEARN);
    await send(app, 'Please remember that Mia is five years old');
    await expect.poll(h.count).toBe(1);
    await openMemory(app);
    await app.locator('.mem-item', { hasText: 'Mia' }).locator('[aria-label="Delete memory"]').click();
    await app.click('#choose-list .menu-item.danger');
    await expect.poll(() => texts(app)).toEqual([]);
    await h.answer(0, json({ add: ['Alex is kind.'], update: [{ id: 'm1', text: 'Alex has a cat, Mia, five years old.' }], remove: [] }));
    await expect.poll(() => texts(app)).toEqual(['Alex is kind.']);
    expect(h.count()).toBe(1);
  });

  test('one you give to someone else meanwhile is not changed; and when the second request fails, the rest of the first answer is kept', async ({ app }) => {
    const h = await hold(app, LEARN);
    await send(app, 'Please remember that Mia is five years old');
    await expect.poll(h.count).toBe(1);
    await openMemory(app);
    await app.locator('.mem-item', { hasText: 'Mia' }).locator('[aria-label="Edit memory"]').click();
    await app.selectOption('.mem-item select', 'coder');
    await app.locator('.mem-item button', { hasText: 'Save' }).click();
    await expect.poll(async () => (await settings(app)).memories[0].scope).toBe('coder');
    let failed = 0;
    await app.route(`${MOCK}/**`, (route) => {
      if (!(route.request().postData() || '').includes(LEARN)) return route.fallback();
      failed++;
      return route.fulfill({ status: 400, headers: { 'access-control-allow-origin': '*', 'content-type': 'application/json' }, body: '{"error":{"message":"no"}}' });
    });
    await h.answer(0, json({ add: ['Alex is kind.'], update: [{ id: 'm1', text: 'Alex has a cat, Mia, five years old.' }], remove: [] }));
    await expect.poll(() => texts(app), { timeout: 20000 }).toEqual(['Alex has a cat, Mia.', 'Alex is kind.']);
    expect(failed).toBeGreaterThan(0);
  });

  test('two chats that change the same memory: neither loses what the other learned', async ({ app }) => {
    const h = await hold(app, LEARN);
    await send(app, 'Please remember that Mia is five years old');
    await expect.poll(h.count).toBe(1);
    await app.click('#menu-btn');
    await app.click('#drawer-new');
    await send(app, 'Please remember that Mia is grey');
    await expect.poll(h.count).toBe(2);
    await h.answer(0, json({ add: [], update: [{ id: 'm1', text: 'Alex has a cat, Mia, five years old.' }], remove: [] }));
    await expect.poll(() => texts(app)).toEqual(['Alex has a cat, Mia, five years old.']);
    await h.answer(1, json({ add: [], update: [{ id: 'm1', text: 'Alex has a grey cat, Mia.' }], remove: [] }));
    await expect.poll(h.count).toBe(3);
    expect(h.held[2].body).toContain('five years old');
    await h.answer(2, json({ add: [], update: [{ id: 'm1', text: 'Alex has a grey cat, Mia, five years old.' }], remove: [] }));
    await expect.poll(() => texts(app)).toEqual(['Alex has a grey cat, Mia, five years old.']);
  });
});

test.describe('while a persona writes its notes on a chat', () => {
  test.use({ appSettings: { prefs: { learn: true, useMemory: true, episodes: true, episodeEvery: 2, learnEvery: 6 } } });
  test('notes you change meanwhile stay as you wrote them', async ({ app }) => {
    const h = await hold(app, NOTES);
    await send(app, 'Let us talk about apples for a while');
    await expect.poll(h.count).toBe(1);
    await h.answer(0, json({ notes: ['We talked about apples.'] }));
    await expect.poll(async () => (await texts(app)).length).toBe(1);
    await send(app, 'Which apples are the sweetest ones?');
    await expect.poll(h.count).toBe(2);
    await openMemory(app);
    await editTo(app, 'apples', '- We talked about pears, really.');
    await h.answer(1, json({ notes: ['We talked about sweet apples.'] }));
    await app.waitForTimeout(800);
    expect(await texts(app)).toEqual(['- We talked about pears, really.']);
    await closeSheets(app);
    await send(app, 'And which ones are sour?');
    await expect.poll(h.count).toBe(3); // read again, with yours
    expect(h.held[2].body).toContain('pears, really');
    await idle(app);
  });
});

test.describe('a persona that is deleted', () => {
  const zed = { id: 'p_zed', name: 'Zed', avatar: { emoji: '🦓', bg: '#64748b' }, prompt: 'You are Zed.', description: '' };
  test.use({ appSettings: { personas: [...BUILTIN_PERSONAS.map((p) => ({ ...p, builtin: true })), zed], defaultPersonaId: 'p_zed', memories: [mem('m1', 'Alex has a cat, Mia.', { scope: 'p_zed' })], prefs: { learn: true, useMemory: true, episodes: false, learnEvery: 1, tools: true } } });

  test('leaves no memory behind that it learned a moment later', async ({ app }) => {
    app.on('dialog', (d) => d.accept());
    const h = await hold(app, LEARN);
    await send(app, 'Please remember that Mia is five years old');
    await expect.poll(h.count).toBe(1);
    await app.evaluate(() => document.querySelector('#open-personas').click());
    await app.locator('#persona-list .persona-item', { hasText: 'Zed' }).click();
    await app.click('#pe-delete');
    await expect.poll(() => texts(app)).toEqual([]);
    await h.answer(0, json({ add: ['Mia is five years old.'], update: [], remove: [] }));
    await app.waitForTimeout(800);
    expect(await texts(app)).toEqual([]);
  });

  test('while its reply runs: the reply comes, and the chat goes on', async ({ app }) => {
    app.on('dialog', (d) => d.accept());
    const h = await hold(app, 'SLOWONE');
    await app.fill('#input', 'SLOWONE please');
    await app.click('#send-btn');
    await expect.poll(h.count).toBe(1);
    await app.evaluate(() => document.querySelector('#open-personas').click());
    await app.locator('#persona-list .persona-item', { hasText: 'Zed' }).click();
    await app.click('#pe-delete');
    await closeSheets(app);
    await h.answer(0, sse({ content: 'Here is the answer.' }));
    await idle(app);
    await expect(app.locator('.msg.assistant').last()).toContainText('Here is the answer.');
    await app.fill('#input', 'And another');
    await app.click('#send-btn');
    await expect.poll(h.count).toBe(2);
    await h.answer(1, sse({ content: 'Another answer.' }));
    await idle(app);
    await expect(app.locator('.msg.assistant')).toHaveCount(2);
    await expect(app.locator('.msg.assistant').last()).toContainText('Another answer.');
    expect(await texts(app)).toEqual([]);
  });

  test('by the assistant while you edit it: Save keeps what you wrote', async ({ app }) => {
    const h = await hold(app, 'DELETEZED');
    await app.evaluate(() => document.querySelector('#open-personas').click());
    await app.locator('#persona-list .persona-item', { hasText: 'Assistant' }).first().waitFor();
    await closeSheets(app);
    await app.click('#persona-name-btn');
    await app.locator('#chat-persona-current button', { hasText: 'Change' }).click();
    await app.locator('#chat-persona-picker .persona-item', { hasText: 'Persona Maker' }).click();
    await closeSheets(app);
    await app.fill('#input', 'DELETEZED');
    await app.click('#send-btn');
    await expect.poll(h.count).toBe(1);
    await h.answer(0, call('edit_persona', { persona: 'Zed', delete: true }));
    await expect(app.locator('#ask-options .menu-item', { hasText: 'Delete it' })).toBeVisible();
    await app.evaluate(() => document.querySelector('#open-personas').click());
    await app.evaluate(() => [...document.querySelectorAll('#persona-list .persona-item')].find((x) => x.textContent.includes('Zed')).click());
    await app.evaluate(() => (document.querySelector('#pe-prompt').value = 'You are Zed, and this took me an hour.'));
    await app.evaluate(() => [...document.querySelectorAll('#ask-options .menu-item')].find((x) => x.textContent.includes('Delete it')).click());
    await expect.poll(async () => (await settings(app)).personas.some((p) => p.name === 'Zed')).toBe(false);
    await app.evaluate(() => document.querySelector('#pe-save').click());
    await expect.poll(async () => (await settings(app)).personas.find((p) => p.name === 'Zed')?.prompt).toBe('You are Zed, and this took me an hour.');
  });
});

test.describe('a persona the assistant writes', () => {
  const mia = { id: 'p_mia', name: 'Mia', avatar: { emoji: '🎭', bg: '#64748b' }, prompt: 'Mia', description: '', cardMode: true, card: { name: 'Mia', description: 'Mia is a sailor.' } };
  const pal = { id: 'p_pal', name: 'Pal', avatar: { emoji: '🐧', bg: '#64748b' }, prompt: 'You are Pal, written by me.', description: '' };
  test.use({ appSettings: { personas: [...BUILTIN_PERSONAS.map((p) => ({ ...p, builtin: true })), mia, pal], defaultPersonaId: 'persona-maker', prefs: { tools: true } } });
  async function run(app, name, args) {
    const h = await hold(app, 'WRITEIT');
    await app.fill('#input', 'WRITEIT');
    await app.click('#send-btn');
    await expect.poll(h.count).toBe(1);
    await h.answer(0, call(name, args));
    await app.locator('#ask-options .menu-item').first().click();
    await expect.poll(h.count).toBe(2);
    await h.answer(1, sse({ content: 'Done.' }));
  }

  test('its look goes to the new persona, not to a character with the same name', async ({ app }) => {
    await run(app, 'save_persona', { name: 'Mia', prompt: 'You are Mia, in a chat.', description: 'x', look: { appearance: 'red hair' } });
    await expect.poll(async () => (await settings(app)).personas.filter((p) => p.name === 'Mia').map((p) => [!!p.cardMode, p.look?.words || ''])).toEqual([[true, ''], [false, 'red hair']]);
  });
  for (const [tool, args] of [
    ['edit_persona', { persona: 'Pal', set: { prompt: 'You are Pal, rewritten.' } }],
    ['save_persona', { name: 'Pal', prompt: 'You are Pal, rewritten.', description: 'x' }],
  ])
    test(`${tool}: what you had written is in its version history`, async ({ app }) => {
      await run(app, tool, args);
      await expect.poll(async () => (await settings(app)).personas.find((p) => p.id === 'p_pal').prompt).toBe('You are Pal, rewritten.');
      expect((await settings(app)).personas.find((p) => p.id === 'p_pal').history?.map((h) => h.prompt)).toEqual(['You are Pal, written by me.']);
    });
});

test.describe('the memory lists', () => {
  const long = 'Alex likes long walks in the early morning along the river, with the dog, a flask of tea and some music, on most days of the week.';
  test.use({ appSettings: { memories: [mem('m1', long, { source: 'manual', scope: 'global' }), mem('m2', 'Alex has a cat.', { scope: 'global' })] } });

  test('Shorten does not write over what you changed while it ran', async ({ app }) => {
    const h = await hold(app, 'long walks');
    await openMemory(app);
    await app.click('#mem-shorten');
    await expect.poll(h.count).toBe(1);
    await editTo(app, 'long walks', 'Alex runs marathons now.');
    await h.answer(0, json({ items: [{ id: 'm1', text: 'Alex likes morning walks.' }] }));
    await expect(app.locator('#mem-shorten')).toBeEnabled();
    expect((await texts(app))[0]).toBe('Alex runs marathons now.');
    await expect(app.locator('.mem-item', { hasText: 'marathons' })).toHaveCount(1);
  });

  test('This chat: a memory you are adding is still there after a tap on another one’s pin', async ({ app }) => {
    await app.click('#persona-name-btn');
    await app.click('#chat-mem-box summary');
    await app.fill('.cm-add input', 'Alex is allergic to nuts');
    await app.selectOption('.cm-add select', 'global');
    await app.locator('.cm-item', { hasText: 'cat' }).locator('.mem-btn').first().click();
    await expect(app.locator('.cm-add input')).toHaveValue('Alex is allergic to nuts');
    await expect(app.locator('.cm-add select')).toHaveValue('global');
    await app.locator('.cm-add button').click();
    await expect(app.locator('.cm-text', { hasText: 'nuts' })).toHaveCount(1);
    await expect(app.locator('.cm-add input')).toHaveValue('');
  });
});

test.describe('a memory half typed in This chat', () => {
  test.use({ appSettings: { memories: [mem('m1', 'Alex has a cat.', { scope: 'global' })] } });
  test('is there again after the panel was drawn for another chat', async ({ app }) => {
    const panel = async () => {
      await app.click('#persona-name-btn');
      if (!(await app.locator('#chat-mem-box').evaluate((d) => d.open))) await app.click('#chat-mem-box summary');
      await expect(app.locator('.cm-add input')).toBeVisible();
    };
    await send(app, 'First chat');
    await panel();
    await app.fill('.cm-add input', 'Alex is allergic to nuts');
    await closeSheets(app);
    await app.click('#menu-btn');
    await app.click('#drawer-new');
    await send(app, 'Second one');
    await panel();
    await expect(app.locator('.cm-add input')).toHaveValue('');
    await closeSheets(app);
    await app.click('#menu-btn');
    await app.locator('.conv-item', { hasText: 'First chat' }).click();
    await panel();
    await expect(app.locator('.cm-add input')).toHaveValue('Alex is allergic to nuts');
    await app.locator('.cm-add button').click();
    await expect(app.locator('.cm-text', { hasText: 'nuts' })).toHaveCount(1);
    await expect(app.locator('.cm-add input')).toHaveValue('');
  });
});

test.describe('after tidying up', () => {
  const undo = { at: 1, removed: [mem('m9', 'A secret of Alex.', { scope: 'global' })], updated: [] };
  test.use({ appSettings: { memories: [mem('m1', 'Alex has a cat.', { scope: 'global' })], tidyUndo: undo } });
  test('“Forget everything” leaves no old texts to bring back', async ({ app }) => {
    app.on('dialog', (d) => d.accept());
    await openMemory(app);
    await expect(app.locator('#mem-tidy-undo')).toBeVisible();
    await app.click('#mem-clear');
    await expect(app.locator('.mem-item')).toHaveCount(0);
    await expect(app.locator('#mem-tidy-undo')).toBeHidden();
    await expect.poll(async () => JSON.stringify(await settings(app))).not.toContain('A secret of Alex');
  });
});

test.describe('the Skills screen', () => {
  const skill = (id, name, more = {}) => ({ id, name, description: `About ${name}.`, instructions: 'First line.\nSecond line.', files: { 'style.md': 'Soft light.' }, enabled: true, createdAt: 1, updatedAt: 1, ...more });
  test.use({ appSettings: { agentSkills: [skill('s1', 'ink-style'), skill('s2', 'other-one'), skill('s3', 'third-one')], prefs: { tools: true } } });
  const item = (app, name = 'ink-style') => app.locator('#askill-list .skill-item', { hasText: name });
  const openSkills = (app) => app.evaluate(() => document.querySelector('#open-askills').click());

  test('text typed in a skill’s file stays when another skill is switched off, and when the skill is saved', async ({ app }) => {
    await openSkills(app);
    await item(app).locator('summary').click();
    await item(app).locator('.skill-file', { hasText: 'style.md' }).click();
    await item(app).locator('.skill-file-text').fill('Hard rim light, typed for ten minutes.');
    await item(app, 'other-one').locator('input[type=checkbox]').click();
    await expect(item(app).locator('.skill-file-text')).toHaveValue('Hard rim light, typed for ten minutes.');
    await item(app).locator('input.field').first().fill('About ink.');
    await item(app).locator('button', { hasText: /^Save$/ }).click();
    if (!(await item(app).getAttribute('open'))?.length && !(await item(app).evaluate((d) => d.open))) await item(app).locator('summary').click();
    await expect(item(app).locator('.skill-file-text')).toHaveValue('Hard rim light, typed for ten minutes.');
    await item(app).locator('.skill-file-save').click();
    await expect.poll(async () => (await settings(app)).agentSkills.find((k) => k.id === 's1').files['style.md']).toBe('Hard rim light, typed for ten minutes.');
    await item(app).locator('.skill-file-new').click();
    await item(app).locator('.skill-file-name').fill('new.md');
    await item(app).locator('.skill-file-text').fill('A new one.');
    await item(app, 'third-one').locator('input[type=checkbox]').click();
    await expect(item(app).locator('.skill-file-name')).toHaveValue('new.md');
    await item(app).locator('.skill-file-save').click();
    await expect.poll(async () => Object.keys((await settings(app)).agentSkills.find((k) => k.id === 's1').files)).toEqual(['style.md', 'new.md']);
  });

  test('a picture in an imported zip is left out, and it is said', async ({ app }) => {
    await openSkills(app);
    const zip = zipSync({ 'cards/SKILL.md': strToU8('---\nname: cards\ndescription: Makes cards\n---\nSee logo.png'), 'cards/logo.png': new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0, 1, 2, 3, 0, 0, 0, 13, 0, 255, 254, 0]) });
    await app.setInputFiles('#askill-file', { name: 'cards.zip', mimeType: 'application/zip', buffer: Buffer.from(zip) });
    await expect(app.locator('#toast')).toContainText('Imported 1 skill. Left out, not text: logo.png');
  });

  /** The assistant changes the skill while its row is open; what it asks for is answered when `go` is called. */
  async function assistant(app, args) {
    const h = await hold(app, 'EDITSKILL');
    await app.fill('#input', 'EDITSKILL');
    await app.click('#send-btn');
    await expect.poll(h.count).toBe(1);
    await openSkills(app);
    await item(app).locator('summary').click();
    return async () => {
      await h.answer(0, call('edit_skill', { name: 'ink-style', ...args }));
      await expect.poll(h.count).toBe(2);
      await h.answer(1, sse({ content: 'Done.' }));
    };
  }

  test('Save writes only what you changed: the assistant’s new instructions stay', async ({ app }) => {
    const go = await assistant(app, { instructions: 'Written by the assistant.' });
    await item(app).locator('input.field').first().fill('About ink, by me.');
    await go();
    await item(app).locator('button', { hasText: /^Save$/ }).click();
    await expect.poll(async () => (await settings(app)).agentSkills.find((k) => k.id === 's1')).toMatchObject({ description: 'About ink, by me.', instructions: 'Written by the assistant.' });
  });

  test('your text in a skill the assistant deleted stays when the list is drawn again; Delete there throws it away', async ({ app }) => {
    app.on('dialog', (d) => d.accept());
    const go = await assistant(app, { delete: true });
    await item(app).locator('textarea').first().fill('Written by me.');
    await go();
    await expect.poll(async () => (await settings(app)).agentSkills.some((k) => k.id === 's1')).toBe(false);
    await item(app, 'other-one').locator('input[type=checkbox]').click();
    await expect(item(app).locator('textarea').first()).toHaveValue('Written by me.');
    await closeSheets(app);
    await openSkills(app);
    await expect(item(app).locator('textarea').first()).toHaveValue('Written by me.');
    await item(app).locator('button', { hasText: /^Save$/ }).click();
    await expect.poll(async () => (await settings(app)).agentSkills.find((k) => k.name === 'ink-style')?.instructions).toBe('Written by me.');
    await item(app).locator('summary').click();
    await item(app).locator('textarea').first().fill('More.');
    await item(app).locator('button', { hasText: /^Delete$/ }).click();
    await expect(item(app)).toHaveCount(0);
  });

  test('another file or a new one: the text typed in this one is kept, and not asked about (744)', async ({ app }) => {
    const seen = [];
    app.on('dialog', (d) => (seen.push(d.message()), d.dismiss()));
    await openSkills(app);
    await item(app).locator('summary').click();
    const text = item(app).locator('.skill-file-text');
    await item(app).locator('.skill-file', { hasText: 'style.md' }).click();
    await text.fill('Typed.');
    await item(app).locator('.skill-file', { hasText: 'style.md' }).click(); // the same one: nothing happens
    await expect(text).toHaveValue('Typed.');
    await item(app).locator('.skill-file-new').click();
    await expect(text).toHaveValue('');
    await expect(app.locator('#toast')).toContainText('style.md is not saved. What you typed is kept');
    await item(app).locator('.skill-file', { hasText: 'style.md – not saved' }).click();
    await expect(text).toHaveValue('Typed.');
    expect(seen).toEqual([]);
  });

  test('Both changed the instructions: you are asked before yours replace the assistant’s', async ({ app }) => {
    const seen = [];
    let yes = false;
    app.on('dialog', (d) => (seen.push(d.message()), yes ? d.accept() : d.dismiss()));
    const go = await assistant(app, { instructions: 'Written by the assistant.' });
    await item(app).locator('textarea').first().fill('Written by me.');
    await go();
    const save = item(app).locator('button', { hasText: /^Save$/ });
    await save.click();
    expect(seen).toHaveLength(1);
    expect((await settings(app)).agentSkills.find((k) => k.id === 's1').instructions).toBe('Written by the assistant.');
    await expect(item(app).locator('textarea').first()).toHaveValue('Written by me.');
    yes = true;
    await save.click();
    await expect.poll(async () => (await settings(app)).agentSkills.find((k) => k.id === 's1').instructions).toBe('Written by me.');
  });

  test('A skill the assistant deleted while you were writing in it is put back by Save', async ({ app }) => {
    const go = await assistant(app, { delete: true });
    await item(app).locator('textarea').first().fill('Written by me.');
    await go();
    await item(app).locator('button', { hasText: /^Save$/ }).click();
    await expect.poll(async () => (await settings(app)).agentSkills.find((k) => k.name === 'ink-style')?.instructions).toBe('Written by me.');
  });
});
