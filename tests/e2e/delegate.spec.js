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
