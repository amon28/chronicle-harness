import { test, expect, MOCK, send } from './helpers.js';

const put = async (app, conv) => {
  await app.evaluate(
    (cv) =>
      new Promise((resolve) => {
        const q = indexedDB.open('chronicle');
        q.onsuccess = () => {
          const t = q.result.transaction('conversations', 'readwrite');
          t.objectStore('conversations').put(cv);
          t.oncomplete = resolve;
        };
      }),
    conv,
  );
  await app.reload();
  await app.waitForSelector('body[data-ready="1"]');
  await app.evaluate(() => document.querySelector('.mode-tab[data-mode="rp"]')?.click());
  await app.click('#menu-btn');
  await app.click(`.conv-item:has-text("${conv.title}")`);
};
const chat = (more = {}) => ({
  id: 'rpi', title: 'The mill road', createdAt: 1, updatedAt: Date.now(), personaId: 'roleplay',
  messages: [{ role: 'user', content: 'We set out.', at: 1 }, { role: 'assistant', content: 'The road is long.', personaId: 'roleplay', at: 2 }], ...more,
});
const sent = async (request) => (await (await request.get(MOCK + '/__requests')).json()).filter((r) => r.messages);
const prompt = async (request, word) => JSON.stringify((await sent(request)).filter((r) => JSON.stringify(r.messages.at(-1)).includes(word) || JSON.stringify(r.messages).includes(word)).at(-1)?.messages || '');

test.describe('lorebook by meaning', () => {
  test.use({ appSettings: { prefs: { smartMemory: true, storyMemory: false, learn: false }, lorebooks: [{ id: 'lb', name: 'World', byMeaning: true, entries: [{ id: 'e1', name: 'Aldric', keys: ['Aldric'], content: 'Aldric is the king and wears a tin crown.', enabled: true }, { id: 'e2', name: 'Soup', keys: ['soup'], content: 'Pasta soup is served on Mondays.', enabled: true }] }] } });
  test('an entry reaches the very reply its meaning fits, without its keyword', async ({ app, request }) => {
    await app.addInitScript(() => {
      const TOPICS = [['king', 'ruler', 'throne'], ['pasta', 'soup']];
      globalThis.__ocmEmbedder = async (texts) => texts.map((t) => TOPICS.map((ws) => (ws.some((w) => t.toLowerCase().includes(w)) ? 1 : 0)).concat([0.05]));
    });
    await put(app, chat({ lorebookIds: ['lb'] }));
    await send(app, 'Who sits on the throne here?');
    const p = await prompt(request, 'Who sits on the throne');
    expect(p).toContain('tin crown');
    expect(p).not.toContain('served on Mondays');
  });
});

test.describe('story goal', () => {
  test.use({ appSettings: { prefs: { storyMemory: false, learn: false } } });
  test('is written in the chat settings and steers the next reply', async ({ app, request }) => {
    await put(app, chat());
    await app.click('#persona-name-btn');
    await app.click('#goal-box > summary');
    await app.fill('#goal-text', 'They find the lost bell');
    await app.click('#goal-box .lore-adv summary');
    await app.fill('#goal-steps-text', 'They hear it ring\nThey dig');
    await app.locator('#goal-steps-text').blur();
    await expect(app.locator('#goal-steps label')).toHaveCount(2);
    await app.locator('#goal-steps input').first().check();
    await expect(app.locator('#goal-sum')).toHaveText('1 of 2');
    await app.evaluate(() => document.querySelectorAll('.sheet.open [data-close]').forEach((x) => x.click()));
    await send(app, 'We walk on.');
    const p = await prompt(request, 'We walk on.');
    expect(p).toContain('Goal: They find the lost bell');
    expect(p).toContain('Next: They dig');
    // looked at after three replies: it happened
    await send(app, 'On.');
    await send(app, 'And on.');
    await expect(app.locator('.toast', { hasText: 'Story goal reached: They dig' })).toBeVisible();
    await app.click('#persona-name-btn');
    await expect(app.locator('#goal-sum')).toHaveText('2 of 2');
    await app.evaluate(() => (document.querySelector('#goal-box').open = true));
    await app.click('#goal-plan');
    await expect(app.locator('#goal-steps label')).toHaveText(['They hear a bell', 'They open the well']);
  });
});

test.describe('a group talks by itself', () => {
  test.use({ appSettings: { prefs: { storyMemory: false, learn: false }, personas: [{ id: 'ann', name: 'Ann', prompt: 'You are Ann.', rp: true }, { id: 'ben', name: 'Ben', prompt: 'You are Ben.', rp: true }] } });
  test('in turns, until you write', async ({ app }) => {
    await app.addInitScript(() => (globalThis.__ocmAutoGap = 700));
    await put(app, chat({ title: 'Ann and Ben', personaId: 'ann', group: { members: ['ann', 'ben'], mode: 'auto' }, messages: [{ role: 'user', content: 'Talk.', at: 1 }, { role: 'assistant', content: 'Ann here.', personaId: 'ann', at: 2 }] }));
    await app.click('#auto-talk');
    const replies = app.locator('.msg.assistant');
    await expect(replies).toHaveCount(4, { timeout: 15000 });
    const said = await replies.allInnerTexts();
    expect(said[1]).toContain('Ben speaking.');
    expect(said[2]).toContain('Ann speaking.');
    await app.fill('#input', 'wait');
    await expect(app.locator('#auto-talk')).toHaveText('⏵ Auto', { timeout: 10000 });
    const n = await replies.count();
    await app.waitForTimeout(1500);
    expect(await replies.count()).toBe(n);
  });
});

test.describe('stages', () => {
  const page = `<b id="n"></b><button id="roll">roll</button><script>
    const show = () => (document.getElementById('n').textContent = 'replies ' + (stage.state || 0));
    stage.on('start', show); stage.on('restore', show);
    stage.on('reply', (e) => { stage.save((stage.state || 0) + 1); stage.tell('COUNT IS ' + stage.state); show(); });
    document.getElementById('roll').onclick = () => stage.say('I rolled 7');
  </script>`;
  test.use({ appSettings: { prefs: { storyMemory: false, learn: false }, stages: [{ id: 'st', name: 'Counter', html: page }] } });
  const inner = (app) => app.frameLocator('.stage-frame').frameLocator('iframe');
  test('follows replies, tells the next one, goes back with a deleted reply', async ({ app, request }) => {
    await put(app, chat({ stageId: 'st' }));
    await expect(inner(app).locator('#n')).toHaveText('replies 1');
    await send(app, 'Onward.');
    await expect(inner(app).locator('#n')).toHaveText('replies 2');
    expect(await prompt(request, 'Onward.')).toContain('COUNT IS 1');
    await inner(app).locator('#roll').click();
    await expect(app.locator('#input')).toHaveValue('I rolled 7');
    const tall = (await app.locator('#stage-view').boundingBox()).height;
    expect(tall).toBeGreaterThan(50);
    expect(tall).toBeLessThan(110); // as tall as its page
    if (process.env.SHOT) await app.screenshot({ path: process.env.SHOT });
    await app.reload();
    await app.waitForSelector('body[data-ready="1"]');
    await app.evaluate(() => document.querySelector('.mode-tab[data-mode="rp"]')?.click());
    await app.click('#menu-btn');
    await app.click('.conv-item:has-text("The mill road")');
    await expect(inner(app).locator('#n')).toHaveText('replies 2'); // shown again, not counted again
    await app.click('#stage-fold');
    await expect(app.locator('#stage-view')).toBeHidden();
  });
  test('is not in the menu of an agent chat', async ({ app }) => {
    await send(app, 'hello');
    await app.click('#chat-more-btn');
    await app.click('#cm-more');
    await expect(app.locator('#cm-more-list .cm-item:visible').first()).toBeVisible();
    await expect(app.locator('#cm-stage')).toBeHidden();
  });
  test('a ready-made one is picked from the chat menu, and None takes it away', async ({ app }) => {
    await put(app, chat());
    await expect(app.locator('#stage-box')).toBeHidden();
    await app.click('#chat-more-btn');
    if (!(await app.locator('#cm-stage').isVisible())) await app.click('#cm-more');
    await app.click('#cm-stage');
    await app.click('.stage-pick:has-text("Bonds")');
    await expect(inner(app).locator('#list')).toContainText('trust');
    if (process.env.SHOT) await app.screenshot({ path: process.env.SHOT.replace('.png', '2.png') });
    await app.click('#stage-open');
    await app.click('.stage-pick:has-text("None")');
    await expect(app.locator('#stage-box')).toBeHidden();
  });
});

test.describe('a stage that wants out', () => {
  const page = `<b id="n">here</b><script>
    const out = [];
    const note = (x) => { out.push(x); document.getElementById('n').textContent = out.join(' '); };
    fetch('${MOCK}/leak-fetch').then(() => note('fetched'), () => note('nofetch'));
    const i = new Image(); i.onload = i.onerror = () => note('noimg'); i.src = '${MOCK}/leak-img';
    try { parent.parent.document; note('PARENT'); } catch { note('noparent'); }
    try { localStorage.x = 1; note('STORAGE'); } catch { note('nostorage'); }
    setTimeout(() => { location.href = '${MOCK}/leak-nav?x=1'; }, 300);
  </script>`;
  test.use({ appSettings: { prefs: { storyMemory: false, learn: false }, stages: [{ id: 'st', name: 'Bad', html: page }] } });
  test('reaches no address, not even by leaving its page', async ({ app }) => {
    const answered = [];
    app.on('response', (r) => r.url().includes('leak') && answered.push(r.url()));
    await put(app, chat({ stageId: 'st' }));
    const n = app.frameLocator('.stage-frame').frameLocator('iframe').locator('#n');
    await expect(n).toContainText('nofetch');
    await expect(n).toContainText('noparent');
    await expect(n).toContainText('nostorage');
    await app.waitForTimeout(1200);
    expect(answered).toEqual([]);
  });
});

test.describe('a stage made by an agent (576)', () => {
  const mira = { id: 'p_mira', name: 'Mira', avatar: { emoji: '🗺', bg: '#335' }, prompt: '', cardMode: true, rp: true, card: { name: 'Mira', description: 'A guide.', first_mes: 'Ready to go?' } };
  test.use({ appSettings: { prefs: { tools: true, creator: true }, personas: [{ id: 'helper', name: 'Helper', avatar: { emoji: '🤖', bg: '#335' }, prompt: 'You help.' }, mira] } });
  const page = '<b id="n"></b><script>function show(){ n.textContent = "Day " + (stage.state?.day ?? 1); } stage.on("start", show); stage.on("restore", show); stage.on("reply", (r) => { stage.save({ day: (stage.state?.day ?? 1) + (r.data?.days || 1) }); show(); });</script>';
  const inner = (app) => app.frameLocator('.stage-frame').frameLocator('iframe');
  const newWith = async (app) => {
    await app.evaluate(() => document.querySelector('.mode-tab[data-mode="rp"]')?.click());
    await app.click('#menu-btn');
    await app.click('#drawer-new');
    await app.locator('.char-grid .persona-pick[data-pid]', { hasText: 'Mira' }).click();
    await app.click('#char-sheet .primary-btn:has-text("Chat with Mira")');
  };
  const call = async (app, args) => {
    await app.fill('#input', `DOCALLS ${JSON.stringify([['save_stage', args]])}`);
    await app.click('#send-btn');
  };
  test('is tried, asked about, and every new chat with the character starts with it', async ({ app, request }) => {
    await call(app, { name: 'Days', html: page, attach_to: 'Mira', test_data: { days: 3 } });
    await expect(app.locator('#ask-question')).toContainText('Add the stage “Days” and start new chats with Mira with it?');
    await app.click('#ask-options .menu-item:has-text("Add it")');
    await app.waitForFunction(() => !document.body.classList.contains('streaming'), null, { timeout: 20000 });
    const got = (await sent(request)).at(-1).messages.filter((m) => m.role === 'tool').at(-1).content;
    expect(got).toContain('at the start it showed "Day 1"');
    expect(got).toContain('After a reply it showed "Day 4", saved {"day":4}');
    expect(got).toContain('Reopened it showed "Day 4"');
    await newWith(app);
    await expect(inner(app).locator('#n')).toHaveText('Day 1');
    // taken off by hand it stays off
    await app.click('#stage-open');
    await app.click('.stage-pick:has-text("None")');
    await expect(app.locator('#stage-box')).toBeHidden();
    await app.evaluate(() => document.querySelectorAll('.sheet.open [data-close]').forEach((x) => x.click()));
    await send(app, 'hello');
    await expect(app.locator('#stage-box')).toBeHidden();
    await newWith(app);
    await expect(app.locator('#stage-box')).toBeVisible();
  });
  test('is picked in the character editor, and only for roleplay characters', async ({ app }) => {
    await app.evaluate(() => document.querySelector('.mode-tab[data-mode="rp"]')?.click());
    await app.click('#menu-btn');
    await app.click('#open-personas');
    await app.locator('#persona-list .persona-item', { hasText: 'Mira' }).first().click();
    await app.evaluate(() => { const s = document.querySelector('#pe-stage'); s.value = 'ready:Bonds'; s.dispatchEvent(new Event('change')); });
    expect(await app.evaluate(() => document.querySelector('#pe-stage-row').hidden)).toBe(false);
    await app.click('#pe-save');
    await app.evaluate(() => document.querySelectorAll('.sheet.open [data-close]').forEach((x) => x.click()));
    await app.evaluate(() => document.querySelector('#scrim')?.click());
    await newWith(app);
    await expect(inner(app).locator('#list')).toContainText('trust');
  });
  test('with a mistake in it is not saved, and the agent is told which', async ({ app, request }) => {
    await call(app, { name: 'Broken', html: '<script>stage.on("reply", () => nothere.x);</script>' });
    await app.waitForFunction(() => !document.body.classList.contains('streaming'), null, { timeout: 20000 });
    await expect(app.locator('#ask-sheet')).not.toHaveClass(/open/);
    expect((await sent(request)).at(-1).messages.filter((m) => m.role === 'tool').at(-1).content).toContain('nothere is not defined');
  });
});
