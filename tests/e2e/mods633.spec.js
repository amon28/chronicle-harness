// Decisions 633–635: a mod's guard over every tool call, values kept with the reply that set them, and mods that are
// easier to write: errors with their line, a test, pages opened by a button, pop-ups, what an update changes.
import { test, expect, send } from './helpers.js';

const install = (app, manifest, code) =>
  app.evaluate(
    async ({ manifest, code }) => {
      const done = globalThis.__ocmMods.confirmInstall({ manifest: { version: '1.0.0', permissions: [], name: manifest.id, ...manifest }, code: `/*! @mod ${JSON.stringify(manifest)} */\n${code}` });
      document.querySelector('#mi-go').click();
      return done;
    },
    { manifest, code },
  );
/** The model, answered by the test: fn(body, the tool results since your message) → a text or { calls: [[name, args], …] }. */
async function model(app, fn) {
  const bodies = [];
  await app.route(/\/chat\/completions/, async (route) => {
    const body = route.request().postDataJSON();
    const since = body.messages.slice(body.messages.findLastIndex((m) => m.role === 'user'));
    bodies.push(body);
    const r = fn(body, since.filter((m) => m.role === 'tool').map((m) => String(m.content)), String(since[0]?.content || ''));
    const chunk = (d, f) => `data: ${JSON.stringify({ choices: [{ index: 0, delta: d, finish_reason: f || null }] })}\n\n`;
    const out = typeof r === 'string' ? chunk({ content: r }) + chunk({}, 'stop') : chunk({ tool_calls: r.calls.map((c, i) => ({ index: i, id: `c${bodies.length}_${i}`, type: 'function', function: { name: c[0], arguments: JSON.stringify(c[1]) } })) }) + chunk({}, 'tool_calls');
    await route.fulfill({ status: 200, headers: { 'content-type': 'text/event-stream', 'access-control-allow-origin': '*' }, body: out + 'data: [DONE]\n\n' });
  });
  return bodies;
}
const last = (app) => app.locator('.msg.assistant').last();
const sendRaw = async (app, text) => {
  await app.fill('#input', text);
  await app.click('#send-btn');
};

test.describe('a guard', () => {
  test.use({ appSettings: { prefs: { tools: true, checkWork: false } } });
  const LOCK = `mod.guard(({ name, args }, about) => {
    mod.log(about.by + ' ' + name);
    if (name === 'delete_file') return { block: 'deleting is off' };
    if (name === 'write_file' && args.path.startsWith('ask')) return { ask: 'It writes ' + args.path, key: 'writes' };
    if (name === 'read_file') throw new Error('my guard has a bug');
  });`;
  const calls = (app, list) => model(app, (b, t, u) => (!b.tools?.length ? 'side' : u.includes('GO') && t.length < list.length ? { calls: [list[t.length]] } : 'ANSWER ' + t.join(' || ')));

  test('refuses, asks once per chat, and refuses when it fails; the card names the mod', async ({ app }) => {
    expect((await install(app, { id: 'lock', name: 'Lock', permissions: ['toolhook'] }, LOCK)).ok).toBe(true);
    await calls(app, [['delete_file', { path: 'a.txt' }], ['write_file', { path: 'ask1.txt', content: 'x' }], ['write_file', { path: 'ask2.txt', content: 'x' }], ['read_file', { path: 'ask1.txt' }], ['list_files', {}]]);
    await sendRaw(app, 'GO');
    await expect(app.locator('#ask-question')).toContainText('🧩 Lock: It writes ask1.txt');
    await app.locator('#ask-options button', { hasText: 'Allow in this chat' }).click();
    await expect(last(app)).toContainText('ANSWER');
    await expect(last(app)).toContainText('Blocked by a mod – Lock: deleting is off');
    await expect(last(app)).toContainText('failed on this one: my guard has a bug');
    await expect(last(app)).toContainText('ask2.txt'); // both written, the second without asking; the list of files ran
    await app.locator('.tool-group > summary').last().click(); // the cards are built when the box is opened
    await expect(app.locator('.tool-card', { hasText: 'blocked by Lock' }).first()).toBeVisible();
    // what was allowed can be taken back
    await app.click('#grants-btn');
    await expect(app.locator('#grants-items')).toContainText('Lock: do not ask again about “writes”');
  });

  test('holds for a helper, a script and the side chat', async ({ app }) => {
    await install(app, { id: 'lock', name: 'Lock', permissions: ['toolhook'] }, LOCK);
    await model(app, (b, t, u) => {
      const has = (n) => b.tools?.some((x) => x.function.name === n);
      if (u.includes('SIDE')) return has('list_files') && !t.length ? { calls: [['read_file', { path: 'x' }]] } : 'SIDE ' + t.join('|');
      if (u.includes('HELP')) return !t.length ? { calls: [['delete_file', { path: 'a.txt' }]] } : 'HELPER GOT ' + t.join('|');
      if (u.includes('GO') && !t.length) return { calls: [['delegate', { task: 'HELP me', tools: 'full' }]] };
      if (u.includes('GO') && t.length === 1) return { calls: [['run_script', { code: 'const r = await tools.delete_file({ path: "a.txt" }); print("SCRIPT GOT " + r.result);' }]] };
      return b.tools?.length ? 'ANSWER ' + t.join(' || ') : 'side';
    });
    await send(app, 'GO');
    await expect(last(app)).toContainText(/HELPER GOT Blocked by a mod – Lock: deleting is off/);
    await expect(last(app)).toContainText(/SCRIPT GOT Blocked by a mod – Lock: deleting is off/);
    const log = () => app.evaluate(() => globalThis.__ocmMods.modHost.instance('lock').logs.join('\n'));
    expect(await log()).toMatch(/helper delete_file[\s\S]*script delete_file/);
    await app.fill('#input', '/btw SIDE what is in x?');
    await app.click('#send-btn');
    await expect(app.locator('#btw-panel .btw-body')).toContainText('SIDE');
    await expect(app.locator('#btw-panel .btw-body')).toContainText('failed on this one');
    expect(await log()).toContain('side read_file');
  });

  test('that cannot start stops every call, also right after the app opens; the assistant can still mend it', async ({ app }) => {
    await install(app, { id: 'lock', name: 'Lock', permissions: ['toolhook'] }, LOCK);
    await app.evaluate(async () => {
      const { modHost } = globalThis.__ocmMods;
      modHost.list()[0].code = 'const a = 1;\nthis is not code';
      modHost.save();
      await modHost.startOne(modHost.list()[0]);
    });
    await calls(app, [['list_files', {}], ['list_mods', {}]]);
    await send(app, 'GO');
    await expect(last(app)).toContainText('checks tool calls and is not running (The code has a syntax error');
    await expect(last(app)).toContainText('main.js line 2: this is not code'); // from list_mods, which answered
  });
});

test.describe('values kept with a reply', () => {
  test.use({ appSettings: { prefs: { checkWork: false } } });
  const GOLD = `mod.on('afterReply', async ({ content }, about) => {
    const s = (await mod.state.get(about)) || { gold: 0 };
    s.gold += Number((content.match(/GOLD (\\d+)/) || [])[1] || 0);
    await mod.state.set(s, about);
    mod.log(about.reply.why);
  });
  mod.command({ name: 'spend', run: () => mod.state.set({ gold: 0 }) });
  mod.on('stateChanged', (s) => mod.status(s ? s.gold + ' gold' : ''));
  mod.panel({ name: 'Purse', pin: true, render: async (about) => 'In the purse: ' + ((await mod.state.get(about)) || { gold: 0 }).gold });`;

  test('Retry, a swipe, another chat, a deleted reply and removing the mod', async ({ app }) => {
    await install(app, { id: 'gold', name: 'Gold', permissions: ['chat', 'storage', 'panel', 'commands'] }, GOLD);
    let n = 0;
    await model(app, (b, t, u) => (/find/.test(u) ? `GOLD ${[5, 7, 1][n++] ?? 0}` : 'a title'));
    const chip = app.locator('#mod-chips');
    const strip = app.locator('.mod-strip');
    await send(app, 'find some');
    await expect(chip).toContainText('5 gold');
    await expect(strip).toContainText('In the purse: 5');
    await send(app, 'find more');
    await expect(chip).toContainText('12 gold');
    await last(app).locator('button[aria-label^="Retry"], button[title^="Retry"], .act:has-text("↻")').first().click();
    await expect(last(app)).toContainText('GOLD 1');
    await expect(chip).toContainText('6 gold'); // 5 + 1, not 12 + 1
    await expect(strip).toContainText('In the purse: 6');
    await last(app).locator('.pager-btn').first().click();
    await expect(last(app)).toContainText('GOLD 7');
    await expect(chip).toContainText('12 gold');
    await expect(strip).toContainText('In the purse: 12');
    expect(await app.evaluate(() => globalThis.__ocmMods.modHost.instance('gold').logs.map((x) => x.slice(9)))).toEqual(['new', 'new', 'retry']);
    // a fork takes its own along: what happens there does not count here
    await app.click('#chat-more-btn');
    await app.click('#cm-fork');
    await expect(app.locator('#toast')).toContainText(/fork/i);
    await expect(chip).toContainText('12 gold');
    await app.evaluate(() => globalThis.__ocmMods.modHost.runCommand('spend', '', {}, null));
    await expect(chip).toContainText('0 gold');
    await app.click('#persona-name-btn');
    await app.click('#chat-fork-box button:has-text("Open the original")');
    await expect(chip).toContainText('12 gold');
    // a new chat has none; back again it is there
    await app.click('#menu-btn');
    await app.click('#drawer-new');
    await expect(chip).not.toContainText('gold');
    await app.reload();
    await app.waitForSelector('body[data-ready="1"]');
    await app.click('#menu-btn');
    await app.locator('.conv-item:not(:has-text("(fork)"))').click();
    await expect(chip).toContainText('12 gold');
    // removed: nothing of it stays in the chat
    await app.evaluate(() => (globalThis.confirm = () => true));
    await app.evaluate(() => document.querySelector('#open-mods').click());
    await app.locator('#mod-list .skill-item summary').click();
    await app.locator('#mod-list button[aria-label="Remove"]').click();
    await expect
      .poll(() =>
        app.evaluate(
          () =>
            new Promise((res) => {
              const r = indexedDB.open('chronicle');
              r.onsuccess = () => {
                const q = r.result.transaction('conversations').objectStore('conversations').getAll();
                q.onsuccess = () => res(JSON.stringify(q.result).includes('modState'));
              };
            }),
        ),
      )
      .toBe(false);
  });
});

test.describe('a panel that takes 0.4 s to draw', () => {
  test.use({ appSettings: { prefs: { checkWork: false } } });
  const WAIT = 'const slow = () => new Promise((r) => setTimeout(r, 400));\n';
  const logs = (app, id) => app.evaluate((id) => globalThis.__ocmMods.modHost.instance(id).logs.map((x) => x.slice(9)), id);
  const run = (app, cmd) => app.evaluate((c) => globalThis.__ocmMods.modHost.runCommand(c, '', {}, null), cmd);
  /** Runs the command while the panel is being drawn again: right after that drawing has read the value. */
  const meanwhile = async (app, id, cmd) => {
    const n = (await logs(app, id)).length;
    await run(app, 'again');
    await expect.poll(async () => (await logs(app, id)).length, { intervals: [20] }).toBeGreaterThan(n);
    await run(app, cmd);
  };

  test('shows a change that came from elsewhere while it was being drawn', async ({ app }) => {
    await install(
      app,
      { id: 'slow', name: 'Slow', permissions: ['storage', 'panel', 'commands'] },
      `${WAIT}mod.panel({ name: 'Purse', pin: true, render: async (about) => { const s = await mod.state.get(about); mod.log('draw'); await slow(); return 'In the purse: ' + (s ? s.gold : 0); } });
      mod.command({ name: 'earn', run: () => mod.state.set({ gold: 6 }) });
      mod.command({ name: 'again', run: () => mod.refresh('Purse') });`,
    );
    const strip = app.locator('.mod-strip');
    await expect(strip).toContainText('In the purse: 0');
    await meanwhile(app, 'slow', 'earn');
    await expect(strip).toContainText('In the purse: 6', { timeout: 4000 });
    await app.waitForTimeout(1500);
    expect(await logs(app, 'slow')).toEqual(['draw', 'draw', 'draw']); // once more, and no more
    // the same for its page under Mod panels
    await app.evaluate(() => globalThis.__ocmMods.modHost.runCommand('again', '', {}, null));
    await app.evaluate(() => document.querySelector('#cm-panels').click());
    await app.locator('#panel-list button', { hasText: 'Purse' }).click();
    await expect(app.locator('#panel-body')).toContainText('In the purse: 6');
  });

  test('that sets its own value at each drawing is not drawn round and round, nor are two of them', async ({ app }) => {
    const panel = (name, end = '') => `mod.panel({ name: '${name}', pin: true, render: async (about) => { mod.log('${name}'); await slow(); const n = ((await mod.state.get()) || 0) + 1; await mod.state.set(n, about); await slow(); ${end} return '${name} ' + n; } });`;
    await install(app, { id: 'one', name: 'One', permissions: ['storage', 'panel', 'commands'] }, `${WAIT}${panel('A', 'mod.state.set(n + 0.5);')}\nmod.command({ name: 'again', run: () => mod.refresh('A') });\nmod.command({ name: 'zero', run: () => mod.state.set(100) });`);
    await expect(app.locator('.mod-strip')).toContainText('A 1');
    await app.waitForTimeout(2000);
    expect(await logs(app, 'one')).toEqual(['A']);
    // a change from elsewhere in the middle of it: one drawing more, and it ends there
    await meanwhile(app, 'one', 'zero');
    await app.waitForTimeout(3500);
    expect(await logs(app, 'one')).toEqual(['A', 'A', 'A']);
    await install(app, { id: 'two', name: 'Two', permissions: ['storage', 'panel'] }, `${WAIT}${panel('B')}\n${panel('C')}`);
    await expect(app.locator('.mod-strip', { hasText: /C \d/ })).toBeVisible();
    await app.waitForTimeout(2500);
    expect((await logs(app, 'two')).sort()).toEqual(['B', 'C']);
  });

  test('keeps what is typed in it when its own tap, or its own drawing, changed the value', async ({ app }) => {
    await install(
      app,
      { id: 'form', name: 'Form', permissions: ['storage', 'panel'] },
      `${WAIT}mod.panel({ name: 'Form', pin: true, render: async () => { mod.log('draw'); await slow(); await mod.state.set({ opened: Date.now() }); return { html: '<input id="t"><button id="b">Add</button><script>b.onclick = () => panel.call(1).then((n) => { b.textContent = "Added " + n; });</script>' }; }, onMessage: async (n) => { await slow(); await mod.state.set({ n }); await slow(); return n; } });`,
    );
    const page = app.frameLocator('.mod-strip .mod-page').frameLocator('iframe');
    await page.locator('#t').fill('half a sentence');
    await app.waitForTimeout(1200);
    await expect(page.locator('#t')).toHaveValue('half a sentence');
    await page.locator('#b').click();
    await expect(page.locator('#b')).toHaveText('Added 1');
    await app.waitForTimeout(1200);
    await expect(page.locator('#t')).toHaveValue('half a sentence');
    expect(await logs(app, 'form')).toEqual(['draw']);
  });

  /** A page with a text field and a button, whose onMessage is the given code; every drawing is in the log. */
  const FORM = (onMessage, wait = '') => `mod.panel({ name: 'Form', pin: true, render: async (about) => { const v = await mod.state.get(about); mod.log('draw'); ${wait} return { html: '<input id="t"><button id="b">value ' + v + '</button><script>b.onclick = () => panel.call(1).then((n) => { b.textContent = n; });</script>' }; }, onMessage: async (n) => { ${onMessage} } });
    mod.command({ name: 'again', run: () => mod.refresh('Form') });`;
  const typeAndTap = async (app) => {
    const page = app.frameLocator('.mod-strip .mod-page').frameLocator('iframe');
    await page.locator('#t').fill('half a sentence');
    await page.locator('#b').click();
    return page;
  };

  test('that sets its value through the mod’s own service, or an event, is drawn once', async ({ app }) => {
    const add = 'const add = async () => { const n = ((await mod.state.get()) || 0) + 1; await mod.state.set(n); return n; };\n';
    const panel = (set) => `mod.panel({ name: 'Tally', pin: true, render: async () => { mod.log('draw'); ${set} return 'done'; } });`;
    await install(app, { id: 'tally', name: 'Tally', permissions: ['storage', 'panel', 'share'] }, `${WAIT}${add}mod.provide('tally', { add });\n${panel(`let t; while (!(t = await mod.use('tally'))) await slow(); await t.add();`)}`);
    await install(app, { id: 'other', name: 'Other', permissions: ['share'] }, `mod.on('mod:drawn', () => mod.emit('bump', 1));`);
    await install(app, { id: 'event', name: 'Event', permissions: ['storage', 'panel', 'share'] }, `${WAIT}${add}mod.on('mod:bump', add);\n${panel(`mod.emit('drawn', 1); await slow();`)}`);
    await expect(app.locator('.mod-strip', { hasText: 'done' })).toHaveCount(2);
    await app.waitForTimeout(3000);
    expect([await logs(app, 'tally'), await logs(app, 'event')]).toEqual([['draw'], ['draw']]);
  });

  test('a page that is answering your tap stays when something else changes the value meanwhile', async ({ app }) => {
    await install(app, { id: 'ask', name: 'Ask', permissions: ['storage', 'panel', 'commands'] }, `${FORM(`await new Promise((r) => setTimeout(r, 1500)); return 'Answer ' + n;`)}\nmod.command({ name: 'earn', run: () => mod.state.set(6) });`);
    const page = await typeAndTap(app);
    await app.waitForTimeout(300);
    await run(app, 'earn');
    await expect(page.locator('#b')).toHaveText('Answer 1');
    await expect(page.locator('#t')).toHaveValue('half a sentence');
    expect(await logs(app, 'ask')).toEqual(['draw']);
  });

  test('a page whose tap waits for something the app cannot follow keeps what is typed', async ({ app }) => {
    // a wait that is neither one of the app's calls nor a timer, and other calls of the mod answered meanwhile
    const wait = `const end = Date.now() + 800; while (Date.now() < end) await new Promise((r) => { const c = new MessageChannel(); c.port1.onmessage = r; c.port2.postMessage(0); });`;
    await install(app, { id: 'blob', name: 'Blob', permissions: ['storage', 'panel', 'commands'] }, `${FORM(`${wait} await mod.state.set(7); await new Promise((r) => setTimeout(r, 400)); return 'Answer ' + n;`)}\nmod.command({ name: 'look', run: () => mod.state.get().then(() => null) });`);
    const page = await typeAndTap(app);
    for (let i = 0; i < 5; i++) await run(app, 'look');
    await expect(page.locator('#b')).toHaveText('Answer 1');
    await app.waitForTimeout(800);
    await expect(page.locator('#t')).toHaveValue('half a sentence');
    expect(await logs(app, 'blob')).toEqual(['draw']);
  });

  test('a page whose tap waited in the mod’s own queue behind a command keeps what is typed', async ({ app }) => {
    await install(
      app,
      { id: 'queue', name: 'Queue', permissions: ['storage', 'panel', 'commands'] },
      `let line = Promise.resolve(); const inTurn = (f) => (line = line.then(f, f));
      ${FORM(`return inTurn(async () => { const v = (await mod.state.get()) || 0; await mod.state.set(v + 1); return 'Added ' + n; });`)}
      mod.command({ name: 'hold', run: () => inTurn(async () => { mod.log('hold'); await new Promise((r) => setTimeout(r, 1500)); await mod.state.get(); }) });`,
    );
    const page = app.frameLocator('.mod-strip .mod-page').frameLocator('iframe');
    await expect(page.locator('#b')).toHaveText('value null');
    await app.evaluate(() => void globalThis.__ocmMods.modHost.runCommand('hold', '', {}, null));
    await expect.poll(() => logs(app, 'queue')).toContain('hold');
    await typeAndTap(app);
    await expect(page.locator('#b')).toHaveText('Added 1');
    await app.waitForTimeout(800);
    await expect(page.locator('#t')).toHaveValue('half a sentence');
    expect(await logs(app, 'queue')).toEqual(['draw', 'hold']);
  });

  test('a tap while the page is being drawn again: the newest value is there in the end', async ({ app }) => {
    await install(app, { id: 'both', name: 'Both', permissions: ['storage', 'panel', 'commands'] }, FORM(`await mod.state.set(n); return 'Answer ' + n;`, 'await new Promise((r) => setTimeout(r, 1000));'));
    const page = app.frameLocator('.mod-strip .mod-page').frameLocator('iframe');
    await expect(page.locator('#b')).toHaveText('value null');
    await run(app, 'again');
    await expect.poll(async () => (await logs(app, 'both')).length, { intervals: [20] }).toBe(2);
    await page.locator('#b').click();
    await expect(page.locator('#b')).toHaveText('value 1', { timeout: 6000 });
    await app.waitForTimeout(1500);
    await expect(page.locator('#b')).toHaveText('value 1');
    expect(await logs(app, 'both')).toEqual(['draw', 'draw', 'draw']);
  });

  test('is not drawn for ever, even where the app takes its own change for another’s', async ({ app }) => {
    // it waits for something the app cannot follow, while a timer of the mod asks the app all the time
    await install(
      app,
      { id: 'mixed', name: 'Mixed', permissions: ['storage', 'panel'] },
      `setInterval(() => mod.state.get(), 5);
      mod.panel({ name: 'Mixed', pin: true, render: async () => { mod.log('draw'); const end = Date.now() + 100; while (Date.now() < end) await new Promise((r) => { const c = new MessageChannel(); c.port1.onmessage = r; c.port2.postMessage(0); }); await mod.state.set(Math.random()); await new Promise((r) => setTimeout(r, 50)); return 'done'; } });`,
    );
    await expect(app.locator('.mod-strip')).toContainText('done');
    await app.waitForTimeout(5000);
    const n = (await logs(app, 'mixed')).length;
    expect(n).toBeLessThan(8);
    await app.waitForTimeout(2000);
    expect((await logs(app, 'mixed')).length).toBe(n);
  });
});

test.describe('writing one', () => {
  test.use({ appSettings: { prefs: { tools: true, checkWork: false, toolCreator: true } } });
  test('a button opens a page, a tap asks and closes it with a text for the box; pop-ups only for a tap', async ({ app }) => {
    await install(
      app,
      { id: 'letters', name: 'Letters', permissions: ['buttons', 'panel', 'commands'] },
      `let who = '';
      mod.button({ name: 'letter', label: 'Letter', run: async () => { who = await mod.choose('To whom?', ['Alex', { label: 'My boss', value: 'boss' }]); return who ? { open: 'Letter' } : { toast: 'Nobody' }; } });
      mod.panel({ name: 'Letter', render: () => ({ html: '<button id="go">Write to ' + who + '</button><script>go.onclick = async () => { if (await panel.call(1)) panel.close({ insert: "Dear " + ' + JSON.stringify(who) + ' }); }</script>' }), onMessage: () => mod.confirm('Really?', { yes: 'Do it' }) });
      mod.command({ name: 'hello', run: () => ({ toast: 'Hi there' }) });
      mod.command({ name: 'fail', run: () => { throw new Error('nope'); } });
      mod.every(1, async () => { try { await mod.confirm('Spam'); } catch (e) { mod.log(e.message); } });`,
    );
    await app.locator('#mod-chips button', { hasText: 'Letter' }).click();
    await expect(app.locator('#choose-title')).toHaveText('🧩 Letters asks');
    await expect(app.locator('#choose-hint')).toHaveText('To whom?');
    await app.locator('#choose-list .menu-item', { hasText: 'My boss' }).click();
    await expect(app.locator('#panel-sheet')).toHaveClass(/open/);
    const page = app.frameLocator('#panel-body .mod-page').frameLocator('iframe');
    await page.locator('#go').click();
    await expect(page.locator('#go')).toHaveText('Write to boss');
    await app.locator('#choose-list .menu-item', { hasText: 'Do it' }).click();
    await expect(app.locator('#panel-sheet')).not.toHaveClass(/open/);
    await expect(app.locator('#input')).toHaveValue('Dear boss');
    await expect.poll(() => app.evaluate(() => globalThis.__ocmMods.modHost.instance('letters').logs.join('\n'))).toContain('work only while a button');
    await expect(app.locator('#choose-sheet')).not.toHaveClass(/open/);
    // a command that only shows a message is done; one that failed stays to be mended
    await app.fill('#input', '/hello');
    await app.click('#send-btn');
    await expect(app.locator('#toast')).toContainText('Hi there');
    await expect(app.locator('#input')).toHaveValue('');
    await app.fill('#input', '/fail now');
    await app.click('#send-btn');
    await expect(app.locator('#toast')).toContainText('nope');
    await expect(app.locator('#input')).toHaveValue('/fail now');
  });

  test('the assistant tries a part and reads the log with the line; an update shows what changes', async ({ app }) => {
    await install(app, { id: 'calc', name: 'Calc', permissions: ['commands'] }, `mod.command({ name: 'sum', run: (t) => {\n  const n = t.split('+').map(Number);\n  return n.nothing.here;\n} });`);
    await model(app, (b, t, u) => {
      if (!b.tools?.length) return 'side';
      const steps = [['load_tools', { names: ['manage_mod', 'read_mod', 'save_mod'] }], ['manage_mod', { id: 'calc', action: 'test', part: 'command', name: 'sum', input: '1+2' }], ['read_mod', { id: 'calc', logs: true }]];
      return u.includes('GO') && t.length < steps.length ? { calls: [steps[t.length]] } : 'ANSWER ' + t.slice(1).join(' || ');
    });
    await send(app, 'GO');
    await expect(last(app)).toContainText(/Failed: Cannot read.*main\.js line 4: return n\.nothing\.here;.*\|\|.*command sum: Cannot read/s);
    const update = (code) => app.evaluate((code) => void globalThis.__ocmMods.confirmInstall({ manifest: { id: 'calc', name: 'Calc', version: '1.0.1', permissions: ['commands'] }, code: `/*! @mod {"id":"calc","version":"1.0.1"} */\n${code}` }), code);
    await update(`mod.command({ name: 'sum', run: (t) => {\n  const n = t.split('+').map(Number);\n  return String(n[0] + n[1]);\n} });`);
    await expect(app.locator('#mi-changes')).toContainText('1 line added, 1 removed');
    await expect(app.locator('#mi-changes .d-add')).toHaveText('+   return String(n[0] + n[1]);');
    await expect(app.locator('#mi-code')).not.toBeVisible();
    await app.click('#mi-cancel');
    await update(`mod.command({ name: 'sum', run: (t) => {\n  const n = t.split('+').map(Number);\n  return n.nothing.here;\n} });`);
    await expect(app.locator('#mi-changes')).toHaveText('The code is the same as the one you have.');
    await app.click('#mi-cancel');
    // a new one: no comparison
    await app.evaluate(() => void globalThis.__ocmMods.confirmInstall({ manifest: { id: 'other', name: 'Other', permissions: [] }, code: 'mod.log(1)' }));
    await expect(app.locator('#mi-changes')).toBeHidden();
  });
});

test.describe('ready-made', () => {
  test.use({ appSettings: { prefs: { trackScene: false, storyMemory: false, checkWork: false } } });
  test('Hit points: counted once per version of a reply, the tag hidden, the character told', async ({ app }) => {
    await app.evaluate(() => document.querySelector('.mode-tab[data-mode="rp"]')?.click());
    await app.evaluate(async () => {
      document.querySelector('#open-mods').click();
      [...document.querySelectorAll('#mod-examples .menu-item')].find((x) => x.textContent.includes('Hit points')).click();
      document.querySelector('#mi-go').click();
      document.querySelectorAll('.sheet.open [data-close]').forEach((x) => x.click());
    });
    const strip = app.locator('.mod-strip');
    await expect(strip).toContainText('20');
    const bodies = await model(app, (b, t, u) => (u.includes('fight') ? 'The blade bites. <hp user="-3" char="-5"/>' : 'x'));
    await send(app, 'fight on');
    await expect(last(app)).toContainText('The blade bites.');
    await expect(last(app)).not.toContainText('hp user');
    await expect(strip).toContainText(/17.*15/);
    await last(app).locator('button[aria-label^="Retry"], button[title^="Retry"], .act:has-text("↻")').first().click();
    await expect(app.locator('.msg.assistant .pager').last()).toContainText('2/2');
    await expect(strip).toContainText(/17.*15/);
    const told = bodies.filter((b) => JSON.stringify(b.messages).includes('fight on')).map((b) => JSON.stringify(b.messages).match(/HP now: [^(]*/)?.[0]);
    expect(told[1]).toBe(told[0]); // Retry was told the same as the first time: 20 and 20
    expect(told[0]).toMatch(/20.*20/);
  });
});

test.describe('a guard and Claude Code', () => {
  test.use({ appSettings: { prefs: { tools: true } } });
  test('the calls it makes to the app’s own tools are checked too (the real bridge, a stand-in agent)', async ({ app }) => {
    await app.addInitScript((port) => {
      globalThis.__ocmShell = {
        status: async () => ({ available: true, installed: true }),
        addListener: async () => ({ remove() {} }),
        kill: async () => {},
        exec: async ({ cmd }) => {
          const head = cmd.split('\n')[0];
          if (head === '# ocm-claude status') return { output: '@@NODE v22.11.0\n@@CLAUDE 2.1.325 (Claude Code)\n@@ACP yes\n@@AUTH yes claude.ai -\n@@END\n', exit: 0 };
          if (head === '# ocm-claude start') {
            const secret = /printf '%s\\n' '([A-Za-z0-9_-]+)' \|/.exec(cmd)[1];
            await fetch(`${globalThis.__MOCK}/__spawn-acp?port=${port}&secret=${encodeURIComponent(secret)}`);
            return { output: `@@PORT ${port}\n`, exit: 0 };
          }
          if (head === '# ocm-claude skills') return { output: '@@PLANNED\n', exit: 0 };
          return { output: '', exit: 0 };
        },
      };
    }, 22053);
    await app.reload();
    await app.waitForSelector('body[data-ready="1"]');
    await install(app, { id: 'lock', name: 'Lock', permissions: ['toolhook'] }, `mod.guard(({ name, args }, about) => (name === 'memory' && args.action === 'add' ? { block: about.by + ' may not add memories' } : null));`);
    await app.click('#model-btn');
    await app.click('#model-list .cc-model >> nth=0', { timeout: 20000 });
    await send(app, 'mcp memory {"action":"add","text":"likes tea"}');
    await expect(last(app)).toContainText('Lock: agent may not add memories', { timeout: 30000 });
    await send(app, 'mcp memory {"action":"list"}');
    await expect(last(app)).toContainText('memory ->', { timeout: 30000 });
    await expect(last(app)).not.toContainText('Blocked by a mod');
  });
});
