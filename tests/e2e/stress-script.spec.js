import { test, expect, MOCK } from './helpers.js';

const idle = (app) => app.waitForFunction(() => !document.body.classList.contains('streaming'), null, { timeout: 30000 });

test.describe('tools', () => {
  test.use({ appSettings: { model: 'hy3', prefs: { tools: true } } });

  test('a script that ran out of time takes its waiting question with it', async ({ app }) => {
    await app.fill('#input', 'DOCALLS [["run_script",{"code":"const r = await tools.write_file({path:\'late.txt\',content:\'x\'}); print(r.ok)","timeout_s":2}]]');
    await app.click('#mode-btn');
    await app.locator('#perm-options .menu-item[data-perm="ask"]').click();
    await app.click('#send-btn');
    await expect(app.locator('#ask-question')).toContainText('Allow ✏️ Write files (a script)', { timeout: 15000 });
    // nobody answers; the script's 2 s pass and the reply finishes
    await expect(app.locator('.msg.assistant').last()).toContainText('RESULTS:', { timeout: 15000 });
    await idle(app);
    await expect(app.locator('#ask-sheet')).not.toHaveClass(/open/);
    await expect(app.locator('#ask-chip')).toBeHidden();
  });

  test('code mode: run_script is always offered, its card lists each call; a helper may script only its own tools (decision 185)', async ({ app, request }) => {
    await app.fill('#input', 'DOCALLS [["run_script",{"code":"await tools.write_file({path:\'a.txt\',content:\'1\'}); const r = await Promise.all([\'a.txt\',\'nope.txt\'].map((path) => tools.read_file({ path }))); print(r.map((x) => x.ok).join(\',\'))"}]]');
    await app.click('#send-btn');
    await idle(app);
    const reqs = (await (await request.get(MOCK + '/__requests')).json()).filter((r) => r.messages);
    expect(reqs[0].tools.map((t) => t.function.name)).toContain('run_script'); // not held back any more
    expect(String(reqs[0].messages[0].content)).toContain('Code mode:');
    const card = app.locator('.tool-card', { hasText: 'Ran a script' }).last();
    await card.locator('summary').click();
    await expect(card).toContainText('3 tool calls from the script:');
    await expect(card.locator('.script-steps li')).toHaveText(['✓ write_file · a.txt', '✓ read_file · a.txt', '✗ read_file · nope.txt']);
    await expect(card).toContainText('true,false');

    // a helper's script: its own tools work, a tool a helper may never have is refused – also from inside a script
    const task = 'look around\nSUBCALLS [["run_script",{"code":"const a = await tools.list_files({}); const b = await tools.search_chats({query:\'x\'}); print(a.ok, b.ok, b.result)"}]]';
    await app.fill('#input', `DOCALLS [["delegate",${JSON.stringify({ task, tools: 'full' })}]]`);
    await app.click('#send-btn');
    await idle(app);
    const all = (await (await request.get(MOCK + '/__requests')).json()).filter((r) => r.messages);
    const out = all.flatMap((r) => r.messages).filter((m) => m.role === 'tool').map((m) => String(m.content));
    expect(out.some((t) => /true false search_chats is not one of your tools, so your script cannot call it either/.test(t))).toBe(true);
  });

  test('a file name with a space, in backticks, is a link to the file; commands and plain text are not', async ({ app }) => {
    await app.fill('#input', 'DOCALLS [["write_file",{"path":"output/my notes.md","content":"# notes\\n"}]]');
    await app.click('#send-btn');
    await idle(app);
    await app.fill('#input', 'FILELINKS');
    await app.click('#send-btn');
    await idle(app);
    const reply = app.locator('.msg.assistant').last();
    await expect(reply.locator('code.ws-file')).toHaveText(['output/my notes.md', 'output/my notes.md:4']);
    await expect(reply.locator('code:not(.ws-file)')).toHaveText(['npm run dev', 'output/my']);
    await reply.locator('code.ws-file').nth(1).click();
    await expect(app.locator('#preview-title')).toHaveText('output/my notes.md');
  });

  test('opening a tool card with a tap leaves the chat where it is – it did not jump to the end 0.7 s later (decision 408)', async ({ app }) => {
    await app.setViewportSize({ width: 412, height: 700 });
    for (let i = 0; i < 3; i++) {
      await app.fill('#input', `hello ${i} ${'word '.repeat(80)}`);
      await app.click('#send-btn');
      await idle(app);
    }
    await app.fill('#input', 'DOCALLS [["write_file",{"path":"output/a.html","content":"<p>x</p>"}]]');
    await app.click('#send-btn');
    await idle(app);
    await app.evaluate(() => document.querySelector('#jump-btn').click());
    await app.waitForTimeout(300);
    const top = () => app.evaluate(() => document.querySelector('#messages').scrollTop);
    const top0 = await top();
    const sum = app.locator('.tool-card summary').last();
    const touch = (type) => sum.evaluate((s, type) => s.dispatchEvent(new TouchEvent(type, { bubbles: true, changedTouches: [new Touch({ identifier: 1, target: s })] })), type);
    await touch('touchstart');
    await sum.click();
    await touch('touchend');
    await expect(app.locator('.tool-card').last()).toHaveAttribute('open', '');
    await app.waitForTimeout(1200); // past the 0.7 s catch-up after a touch
    expect(await top()).toBe(top0);
  });

  test('a provider that refuses the tool results (SubQ Savant) gets them as text, and keeps getting them so (decision 408)', async ({ app, request }) => {
    await request.post(MOCK + '/__reset');
    await app.fill('#input', 'NOTOOLROLE DOCALLS [["write_file",{"path":"output/p.svg","content":"<svg/>"}]]');
    await app.click('#send-btn');
    await idle(app);
    const reply = app.locator('.msg.assistant').last();
    await expect(reply.locator('.tool-card')).toHaveCount(1);
    await expect(reply).not.toContainText('HTTP 400');
    let reqs = (await (await request.get(MOCK + '/__requests')).json()).filter((r) => r.tools?.length && JSON.stringify(r.messages).includes('p.svg'));
    // the call; the refused step; the same step with the tool turns as text (and the done check after it)
    expect(reqs.length).toBeGreaterThanOrEqual(3);
    expect(reqs[1].messages.some((m) => m.role === 'tool')).toBe(true);
    expect(reqs.slice(2).every((r) => !r.messages.some((m) => m.role === 'tool' || m.tool_calls))).toBe(true);
    // the call goes with its result, not in the model's own turn (decision 445)
    expect(reqs[2].messages.some((m) => m.role === 'user' && m.content.startsWith('[Result of your write_file call with {"path":"output/p.svg"') && m.content.includes('Wrote output/p.svg'))).toBe(true);
    expect(JSON.stringify(reqs[2].messages)).not.toContain('→ write_file');
    expect(reqs[2].tools?.length).toBeGreaterThan(0); // the tools are still offered
    // the next tool step in this chat goes as text from the start: no second refusal
    await request.post(MOCK + '/__reset');
    await app.fill('#input', 'NOTOOLROLE DOCALLS [["write_file",{"path":"output/q.svg","content":"<svg/>"}]]');
    await app.click('#send-btn');
    await idle(app);
    reqs = (await (await request.get(MOCK + '/__requests')).json()).filter((r) => r.tools?.length && JSON.stringify(r.messages).includes('q.svg'));
    expect(reqs.length).toBeGreaterThanOrEqual(2);
    expect(reqs.every((r) => !r.messages.some((m) => m.role === 'tool'))).toBe(true);
    await expect(app.locator('.msg.assistant').last()).not.toContainText('HTTP 400');
  });

  test('a model that gets its tool turns as text and writes a call out as text: the call is made (decision 445)', async ({ app, request }) => {
    await request.post(MOCK + '/__reset');
    // the model refuses tool turns first (decision 408), so it gets them as text from then on
    await app.fill('#input', 'NOTOOLROLE DOCALLS [["write_file",{"path":"output/w.svg","content":"<svg/>"}]]');
    await app.click('#send-btn');
    await idle(app);
    await app.fill('#input', 'NOTOOLROLE TEXTCALL');
    await app.click('#send-btn');
    await idle(app);
    const reply = app.locator('.msg.assistant').last();
    await expect(reply.locator('.tool-card')).toHaveCount(1);
    await expect(reply).toContainText('TEXTCALL DONE');
    await expect(reply).toContainText('Saving it.');
    await expect(reply).not.toContainText('→ write_file');
  });

  test('a markdown link to a file opens the file, not a page of the app; a missing one is said; a site stays a site (decision 407)', async ({ app }) => {
    await app.fill('#input', 'DOCALLS [["write_file",{"path":"send/pc-files.py","content":"print(1)\\n"}]]');
    await app.click('#send-btn');
    await idle(app);
    await app.fill('#input', 'MDFILELINKS');
    await app.click('#send-btn');
    await idle(app);
    const page = app.url();
    const reply = app.locator('.msg.assistant').last();
    await reply.locator('a', { hasText: 'pc-files.py (41 KB)' }).click();
    await expect(app.locator('#preview-title')).toHaveText('send/pc-files.py');
    expect(app.url()).toBe(page);
    await app.evaluate(() => document.querySelectorAll('.sheet.open').forEach((x) => x.querySelector('[data-close]')?.click()));
    await expect(app.locator('#preview-sheet')).not.toHaveClass(/open/);
    await reply.locator('a', { hasText: 'gone' }).click();
    await expect(app.locator('#toast')).toContainText("send/nope.py is not one of this chat's files");
    expect(app.url()).toBe(page);
    await expect(reply.locator('a', { hasText: 'a site' })).toHaveAttribute('target', '_blank');
  });
});
