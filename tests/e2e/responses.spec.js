import { test as base, expect, send } from './helpers.js';

// decision 550: a model OpenCode Go offers only through the Responses API (Muse Ember 1.1) is asked there, and its
// sealed reasoning comes back to it with each tool step – and with the saved reply on the next turn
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

// the model list and the Responses endpoint are answered here, from before the app starts
const bodies = [];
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
      const n = bodies.length;
      const out = [ev({ type: 'response.output_item.done', output_index: 0, item: { ...sealed(n, `Thought ${n}.`), status: 'completed' } })];
      const toolStep = n === 1;
      if (toolStep) {
        out.push(ev({ type: 'response.output_item.added', output_index: 1, item: { type: 'function_call', id: 'fc_1', call_id: 'call_r1', name: 'list_files', arguments: '' } }));
        out.push(ev({ type: 'response.output_item.done', output_index: 1, item: { type: 'function_call', id: 'fc_1', call_id: 'call_r1', name: 'list_files', arguments: '{}' } }));
      } else out.push(ev({ type: 'response.output_text.delta', output_index: 1, delta: `Answer ${n}.` }));
      out.push(ev({ type: 'response.completed', response: { status: 'completed', usage: { input_tokens: 50, input_tokens_details: { cached_tokens: 40 }, output_tokens: 5 } } }));
      await route.fulfill({ status: 200, headers: { 'content-type': 'text/event-stream', 'access-control-allow-origin': '*' }, body: out.join('') });
    });
    await use(page);
  },
});
test.use({ appSettings: { model: 'muse-ember-1.1', prefs: { tools: true } } });

test('Muse Ember goes through the Responses API and gets its sealed reasoning back each step', async ({ app: page }) => {
  await send(page, 'What files are there?');
  await expect(page.locator('.msg.assistant').last()).toContainText('Answer 2.');
  expect(bodies).toHaveLength(2);
  expect(bodies[0]).toMatchObject({ model: 'muse-ember-1.1', store: false, include: ['reasoning.encrypted_content'] });
  expect(bodies[0]).not.toHaveProperty('messages');
  expect(bodies[0].tools.some((t) => t.type === 'function' && t.name === 'list_files' && t.parameters)).toBe(true);
  // the tool step: the sealed reasoning, then the call, then its result
  const step = bodies[1].input.slice(-3);
  expect(step[0]).toEqual(sealed(1, 'Thought 1.'));
  expect(step[1]).toEqual({ type: 'function_call', call_id: 'call_r1', name: 'list_files', arguments: '{}' });
  expect(step[2]).toMatchObject({ type: 'function_call_output', call_id: 'call_r1' });

  // next turn: both sealed items go back with the saved reply
  await send(page, 'Thanks');
  await expect(page.locator('.msg.assistant').last()).toContainText('Answer 3.');
  const sent = JSON.stringify(bodies[2].input);
  expect(sent).toContain('SEALED-1');
  expect(sent).toContain('SEALED-2');
  expect(sent.indexOf('SEALED-2')).toBeLessThan(sent.indexOf('Answer 2.'));
});
