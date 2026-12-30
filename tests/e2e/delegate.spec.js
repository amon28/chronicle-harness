import { test, expect, MOCK } from './helpers.js';

test.use({ appSettings: { prefs: { tools: true } } });

test('delegate hands a side job to a helper and returns its answer', async ({ app, request }) => {
  await app.fill('#input', 'DELEGATEME please');
  await app.click('#send-btn');
  await app.waitForFunction(() => !document.body.classList.contains('streaming'), null, { timeout: 20000 });
  await expect(app.locator('.tool-card', { hasText: 'Asked a helper' })).toBeVisible();
  const reqs = (await (await request.get(MOCK + '/__requests')).json()).filter((r) => r.messages);
  const helper = reqs.find((r) => JSON.stringify(r.messages).includes('HELPERJOB'));
  expect(helper).toBeTruthy();
  expect(helper.tools || []).toHaveLength(0);
  expect(helper.messages[0].content).toContain('helper');
  const tool = reqs.at(-1).messages.find((m) => m.role === 'tool');
  expect(tool.content).toContain("[helper model: "); // names the model that did the work
  expect(tool.content).toContain("Could not give the helper: notes.txt]");
});

// decision 513: a helper job can be given to one of the user's personas – its role, its own model, its tools (here
// none) – and leaving persona out is a plain helper, as before
test.describe('a helper as one of your personas', () => {
  test.use({ appSettings: { prefs: { tools: true }, personas: [{ id: 'boss', name: 'Boss', description: 'the chat', prompt: 'You are Boss.' }, { id: 'poet', name: 'Poet Ivy', description: 'rhymes', prompt: 'POET-ROLE You write in rhymes.', model: 'kimi-k3', tools: false }, { id: 'researcher', name: 'Researcher', description: 'web only', prompt: 'You research.', toolset: { files: false, python: false } }], defaultPersonaId: 'boss' } });
  test('does the job in its role, on its model, with its tools', async ({ app, request }) => {
    await app.fill('#input', 'DELEGATEPERSONA please');
    await app.click('#send-btn');
    await app.waitForFunction(() => !document.body.classList.contains('streaming'), null, { timeout: 20000 });
    const reqs = (await (await request.get(MOCK + '/__requests')).json()).filter((r) => r.messages);
    // the persona is offered by name, and is optional
    const main = reqs.find((r) => (r.tools || []).some((t) => t.function?.name === 'delegate'));
    const def = main.tools.find((t) => t.function?.name === 'delegate').function;
    expect(def.parameters.properties.persona.description).toContain('Poet Ivy');
    expect(def.parameters.required).toEqual(['task']);
    const helper = reqs.find((r) => JSON.stringify(r.messages).includes('HELPERJOB2'));
    expect(helper.model).toBe('kimi-k3');
    expect(helper.messages[0].content).toContain('POET-ROLE You write in rhymes.');
    expect(helper.messages[0].content).toContain('Who you are: Poet Ivy');
    expect(helper.tools || []).toHaveLength(0); // the persona has no tools, though "read" was asked
    const tool = reqs.at(-1).messages.find((m) => m.role === 'tool');
    expect(tool.content).toContain('done as the persona Poet Ivy');
  });
  test("keeps to the persona's own tools", async ({ app, request }) => {
    await app.fill('#input', 'DELEGATEPERSONA RESEARCHER please');
    await app.click('#send-btn');
    await app.waitForFunction(() => !document.body.classList.contains('streaming'), null, { timeout: 20000 });
    const reqs = (await (await request.get(MOCK + '/__requests')).json()).filter((r) => r.messages);
    const helper = reqs.find((r) => JSON.stringify(r.messages).includes('HELPERJOB2'));
    const names = (helper.tools || []).map((t) => t.function?.name);
    expect(names).toContain('web_search');
    expect(names).not.toContain('read_file'); // its files group is off
  });
});

// several helpers in one step: each sees what the calls before it wrote (switch call-order)
test.describe('helpers in the order asked', () => {
  const reader = (name, path = 'new.txt') => ['delegate', { tools: 'read', task: `${name} SUBCALLS ${JSON.stringify([['read_file', { path }]])}` }];
  const write = (content) => ['write_file', { path: 'new.txt', content }];
  const say = async (app, calls) => {
    await app.fill('#input', `DOCALLS ${JSON.stringify(calls)}`);
    await app.click('#send-btn');
    await app.waitForFunction(() => !document.body.classList.contains('streaming') && document.querySelector('.msg.assistant .msg-actions'), null, { timeout: 30000 });
  };
  const requests = async (request) => (await (await request.get(MOCK + '/__requests')).json()).filter((r) => r.messages);
  // what each helper's read_file gave it, by the helper's name
  const saw = async (request, name) => {
    const r = (await requests(request)).find((q) => q.messages.some((m) => m.role === 'user' && String(m.content).startsWith(name)) && q.messages.at(-1).role === 'tool');
    return String(r?.messages.at(-1).content);
  };

  test('they read a file after the write in front of them; neighbours work together', async ({ app, request }) => {
    await say(app, [write('fresh words\n'), reader('HELPER-A'), reader('HELPER-B')]);
    expect(await saw(request, 'HELPER-A')).toContain('fresh words');
    expect(await saw(request, 'HELPER-B')).toContain('fresh words');
    // both had begun before one had its file
    const theirs = (await requests(request)).filter((q) => q.messages.some((m) => m.role === 'user' && /^HELPER-/.test(String(m.content))));
    expect(theirs.map((q) => q.messages.at(-1).role)).toEqual(['user', 'user', 'tool', 'tool']);
  });

  test('a write between two helpers: the first sees the old file, the second the new one', async ({ app, request }) => {
    await say(app, [write('old words\n'), reader('HELPER-A'), write('new words\n'), reader('HELPER-B')]);
    expect(await saw(request, 'HELPER-A')).toContain('old words');
    expect(await saw(request, 'HELPER-B')).toContain('new words');
  });

  test('an agent file written in the same step makes them writers: then one after another', async ({ app, request }) => {
    const fixer = (name) => ['delegate', { agent: 'fixer', task: `${name} SUBCALLS ${JSON.stringify([['write_file', { path: 'x.txt', content: name }]])}` }];
    await say(app, [['write_file', { path: '.chronicle/agents/fixer.md', content: '---\ndescription: repairs\ntools: full\n---\nRepair it.' }], fixer('HELPER-A'), fixer('HELPER-B')]);
    const theirs = (await requests(request)).filter((q) => q.messages.some((m) => m.role === 'user' && /HELPER-[AB]/.test(String(m.content))) && !q.messages.some((m) => /DOCALLS/.test(String(m.content))));
    expect(theirs.map((q) => q.messages.at(-1).role)).toEqual(['user', 'tool', 'user', 'tool']);
  });

  test('switched off, the helpers go first as before', async ({ app, request }) => {
    await app.evaluate(() => localStorage.setItem('speed:call-order', '0'));
    await say(app, [write('fresh words\n'), reader('HELPER-A'), reader('HELPER-B')]);
    expect(await saw(request, 'HELPER-A')).toContain('File not found');
  });

  test.describe('beside helpers that write in copies', () => {
    test.use({ appSettings: { prefs: { tools: true, helperCopies: true } } });
    const writer = (path, how = '') => ['delegate', { tools: 'full', task: `WRITER-${path} ${how}SUBCALLS ${JSON.stringify([['write_file', { path, content: 'made by a helper\n' }]])}` }];
    test('one that writes does not go past a read', async ({ app, request }) => {
      await say(app, [write('before\n'), reader('HELPER-A'), ['read_file', { path: 'new.txt' }], writer('new.txt'), writer('two.txt')]);
      const last = (await requests(request)).findLast((q) => q.messages.some((m) => /DOCALLS/.test(String(m.content))));
      const read = last.messages.filter((m) => m.role === 'tool')[2];
      expect(String(read.content)).toContain('before');
    });

    test('one that reads waits for those that write before it', async ({ app, request }) => {
      await say(app, [writer('one.txt', 'PAIRED '), writer('two.txt', 'PAIRED '), reader('HELPER-A', 'two.txt')]);
      expect(await saw(request, 'HELPER-A')).toContain('made by a helper');
      const theirs = (await requests(request)).filter((q) => q.messages.some((m) => m.role === 'user' && /^WRITER-/.test(String(m.content))));
      expect(theirs.map((q) => q.messages.at(-1).role)).toEqual(['user', 'user', 'tool', 'tool']); // they still work together
    });
  });
});
