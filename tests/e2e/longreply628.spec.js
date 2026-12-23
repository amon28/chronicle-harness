import { test, expect, send, MOCK } from './helpers.js';

// Decision 628: a reply with many steps outgrew the model's context and died there: only the messages before it were
// ever compacted. Its first steps are sent as a record now; in the chat they stay as they were.
const PV = { id: 'pvL', kind: 'openai', name: 'My PC', baseUrl: MOCK + '/localpc/v1', apiKey: 'good', auth: 'bearer', via: 'native', models: '', context: 32768, tools: true, vision: false, enabled: true };
const asked = async (request) => (await (await request.get(MOCK + '/__requests')).json()).filter((r) => r.messages);
const FOLD = 'From the app, not the user: this reply is long';
const folds = (r) => r.messages.filter((m) => m.role === 'user' && String(m.content).includes(FOLD));
const prefs = { tools: true, agentMode: 'auto', checkWork: false, maxSteps: 40, compactStyle: 'structured' };

test.describe('a model with a small context', () => {
  test.use({ appSettings: { providers: [PV], model: 'pvL:local-pc', prefs } });
  test('20 big steps: the first ones become a record, the reply goes on to its end', async ({ app, request }) => {
    await app.click('#model-btn');
    await app.locator('#model-list .model-item', { hasText: 'local-pc' }).click();
    await send(app, 'BIGSTEPS 20 go');
    const reply = app.locator('.msg.assistant').last();
    await expect(reply).toContainText('BIGSTEPS done after 20.', { timeout: 40000 });
    const reqs = await asked(request);
    const size = (r) => JSON.stringify(r.messages).length + JSON.stringify(r.tools).length;
    expect(Math.max(...reqs.map(size)) / 4).toBeLessThan(32768 * 0.85); // it stayed under the point where chats are compacted
    const last = reqs.at(-1);
    expect(folds(last)).toHaveLength(1);
    expect(folds(last)[0].content).toMatch(/Its first \d+ steps are no longer sent in full/);
    expect(folds(last)[0].content).toMatch(/created: part1\.txt, part2\.txt/);
    expect(last.messages.some((m) => m.tool_calls?.some((c) => c.id === 'call_bg1'))).toBe(false);
    expect(last.messages.some((m) => m.tool_calls?.some((c) => c.id === 'call_bg20'))).toBe(true);
    expect(last.messages.some((m) => m.role === 'user' && String(m.content).includes('BIGSTEPS 20 go'))).toBe(true); // the question itself stays
    // folded now and then, not at every step: between two folds the start of the prompt is the same
    const kinds = new Set(reqs.map((r) => folds(r)[0]?.content || ''));
    expect(kinds.size).toBeLessThan(5);
    // in the chat: all the steps, and a line that says so
    await expect(reply.locator('.fold-note')).toContainText('sent to the model as a short record now');
    await expect(reply).toContainText('Writing part 1.');
    // the next message starts from the record too
    await send(app, 'thanks, and now?');
    expect(folds((await asked(request)).at(-1))).toHaveLength(1);
  });
});

test.describe('the model refuses the request as too long', () => {
  test.use({ appSettings: { prefs } });
  test('the first steps are folded and it goes on; read_chat "steps" shows them', async ({ app, request }) => {
    await send(app, 'BIGSTEPS 14 REFUSE');
    const reply = app.locator('.msg.assistant').last();
    await expect(reply).toContainText('BIGSTEPS done after 14.', { timeout: 40000 });
    await expect(reply.locator('.msg-error')).toHaveCount(0);
    await request.post(MOCK + '/__reset');
    await send(app, 'DOCALLS [["read_chat",{"id":"steps","from":2,"max_chars":30000}]]');
    const res = (await asked(request)).at(-1).messages.filter((m) => m.role === 'tool').at(-1).content;
    expect(res).toContain('of the long reply, as they were');
    expect(res).toContain('#2 Writing part 2.');
    expect(res).toContain('[write_file {"path":"part2.txt"');
  });
});

test.describe('with a short summary', () => {
  test.use({ appSettings: { providers: [PV], model: 'pvL:local-pc', prefs: { ...prefs, compactStyle: 'both' } } });
  test('a model writes where the work stands, in front of the record', async ({ app, request }) => {
    await app.click('#model-btn');
    await app.locator('#model-list .model-item', { hasText: 'local-pc' }).click();
    await send(app, 'BIGSTEPS 13 go');
    await expect(app.locator('.msg.assistant').last()).toContainText('BIGSTEPS done after 13.', { timeout: 40000 });
    const reqs = await asked(request);
    const sum = reqs.find((r) => JSON.stringify(r.messages).includes('THE STEPS SINCE THEN:'));
    expect(JSON.stringify(sum.messages)).toContain('write_file part1.txt');
    expect(folds(reqs.at(-1))[0].content).toContain('In short: ');
  });
});
