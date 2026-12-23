import { test as base, expect, send } from './helpers.js';

// decision 599 (the owner's screenshot: "The model sent an empty reply" from Muse Ember, under a to-do check): what an
// empty answer of a Responses-API model can be made of, and what the app does with each
const ember = {
  id: 'muse-ember-1.1',
  object: 'model',
  name: 'Muse Ember 1.1',
  type: 'chat',
  capabilities: { tools: { supported: true }, reasoning: { supported: true, effort: ['minimal', 'low', 'medium', 'high'] } },
  modalities: { input: ['text'], output: ['text'] },
  limit: { context: 1048576, output: 270000 },
  api: { responses: { base_url: 'https://opencode.ai/inference/go/openai/v1' } },
  recommended_api: 'responses',
};
const ev = (e) => `event: ${e.type}\ndata: ${JSON.stringify(e)}\n\n`;
const sealed = (n, words) => ({ type: 'reasoning', id: `rs_${n}`, summary: [{ type: 'summary_text', text: words }], encrypted_content: `SEALED-${n}` });


const bodies = [];
let kind = '';
const done = (extra = {}) => ev({ type: 'response.completed', response: { status: 'completed', usage: { input_tokens: 50, output_tokens: 5 }, ...extra } });
const R = "I can't help with getting past a PIN screen.";
const LAST = {
  onlyThinking: () => ev({ type: 'response.output_item.done', output_index: 0, item: { ...sealed(9, 'Hmm.'), status: 'completed' } }) + done(),
  nothing: () => done(),
  refusal: () => ev({ type: 'response.refusal.delta', output_index: 0, delta: R }) + ev({ type: 'response.refusal.done', output_index: 0, refusal: R }) + ev({ type: 'response.output_item.done', output_index: 0, item: { type: 'message', role: 'assistant', content: [{ type: 'refusal', refusal: R }] } }) + done(),
  filter: () => ev({ type: 'response.incomplete', response: { status: 'incomplete', incomplete_details: { reason: 'content_filter' } } }),
  textOnlyAtEnd: () => ev({ type: 'response.output_item.done', output_index: 0, item: { type: 'message', role: 'assistant', content: [{ type: 'output_text', text: 'The PC is locked.' }] } }) + done(),
  answerThenSilent: () => (bodies.length === 2 ? ev({ type: 'response.output_text.delta', output_index: 0, delta: 'It is locked.' }) : '') + done(),
  dropped: () => ev({ type: 'response.created', response: {} }),
};
const test = base.extend({
  page: async ({ page }, use) => {
    bodies.length = 0;
    await page.route('**/v1/models', async (route) => {
      if (route.request().url().includes('/openai/')) return route.fallback();
      const res = await route.fetch();
      const j = await res.json();
      await route.fulfill({ response: res, json: { ...j, data: [...j.data, ember] } });
    });
    await page.route('**/openai/v1/responses', async (route) => {
      const b = route.request().postDataJSON();
      bodies.push(b);
      const args = JSON.stringify({ items: [{ text: 'Unlock the PC', status: 'in_progress' }, { text: 'Open the launcher', status: 'pending' }, { text: 'Update the game', status: 'pending' }] });
      const body = bodies.length === 1
        ? ev({ type: 'response.output_item.done', output_index: 0, item: { type: 'function_call', id: 'fc_1', call_id: 'c1', name: 'todo_write', arguments: args } }) + done()
        : LAST[kind]();
      await route.fulfill({ status: 200, headers: { 'content-type': 'text/event-stream', 'access-control-allow-origin': '*' }, body });
    });
    await use(page);
  },
});
test.use({ appSettings: { model: 'muse-ember-1.1', prefs: { tools: true, lazyTools: false } } });
const go = async (page, k) => {
  kind = k;
  await page.evaluate(() => (globalThis.__ocmRetryMs = [50, 50]));
  await send(page, 'open my pc and log in');
  await page.waitForTimeout(300);
  return page.locator('.msg.assistant').last();
};
const log = (page) => page.evaluate(() => localStorage.getItem('ocm.errlog') || '');

for (const [k, says] of Object.entries({
  onlyThinking: 'The model only thought, and sent no answer',
  nothing: 'The model sent an empty reply, even after trying again',
  filter: "The provider's safety filter stopped the reply",
  dropped: 'The connection ended before anything came',
}))
  test(`nothing came (${k}): the reason is said, and the to-do check does not ask three times more`, async ({ app: page }) => {
    const m = await go(page, k);
    await expect(m).toContainText(says);
    await expect(m).not.toContainText('sent back once');
    await expect(m).toContainText('Resume');
    expect(bodies).toHaveLength(4); // the to-do step, then three tries
    expect(JSON.stringify(bodies[2].input)).not.toContain('arrived empty');
    expect(JSON.stringify(bodies[3].input.at(-1))).toContain('arrived empty');
    await expect.poll(() => log(page)).toContain('What came: finish'); // the log is written a moment later
  });

test('a refusal, and words that come only at the end, are shown', async ({ app: page }) => {
  await expect(await go(page, 'refusal')).toContainText(R);
  await expect(page.locator('.msg.assistant').last()).not.toContainText('empty reply');
  await expect(await go(page, 'textOnlyAtEnd')).toContainText('The PC is locked.');
});

test('silent after the to-do check, as it was told it may be: no error', async ({ app: page }) => {
  const m = await go(page, 'answerThenSilent');
  await expect(m).toContainText('It is locked.');
  await expect(m).toContainText('sent back once');
  await expect(m).not.toContainText('no answer');
  await expect(m).not.toContainText('empty reply');
  expect(bodies).toHaveLength(3);
});
