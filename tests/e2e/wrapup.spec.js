import { test, expect, send, MOCK } from './helpers.js';

// At the step limit the assistant gets one last request without tools to say where things stand (decision 199)
test.use({ appSettings: { prefs: { tools: true, maxSteps: 2, agentMode: 'auto' } } });

test('at the step limit the reply says what is done and what is left, then how to go on', async ({ app, request }) => {
  await send(app, 'STEPLIMIT keep listing files');
  const reply = app.locator('.msg.assistant').last();
  await expect(reply).toContainText('WRAPPED (with tools, tool turns): listed the files; next: read them.', { timeout: 20000 });
  await expect(reply).toContainText('Stopped after 2 tool steps');
  // decision 627: that request starts exactly like the one before it (same tools, same turns), so it comes from the cache
  const reqs = (await (await request.get(MOCK + '/__requests')).json()).filter((r) => r.messages && r.tools?.length);
  const [a, b] = reqs.slice(-2);
  expect(b.tools).toEqual(a.tools);
  expect(b.messages.slice(0, a.messages.length)).toEqual(a.messages);
});
