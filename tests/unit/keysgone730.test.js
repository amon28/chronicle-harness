// Decision 730: a key deleted, changed or renamed while a request or a command that holds it still runs.
import { afterEach, expect, test } from 'vitest';
import { maskKeys, maskResult, runApiRequest, setAgentKeys } from '../../src/agentkeys.js';

const key = (more) => ({ id: 'k1', kind: 'api', name: 'weather', hosts: ['api.example.com'], how: 'bearer', value: 'WEATHER-value-0123456789', ask: false, enabled: true, ...more });
afterEach(() => delete globalThis.__ocmKeyHttp);

test.each([
  ['deleted', []],
  ['given another value', [key({ value: 'ANOTHER-value-987654321' })]],
])('the answer of a request under way does not show the value of a key %s meanwhile', async (_, after) => {
  setAgentKeys([key()]);
  let answer;
  globalThis.__ocmKeyHttp = (url, method, headers) => new Promise((res) => (answer = () => res({ status: 200, headers: { 'content-type': 'text/plain' }, text: `you sent ${headers.Authorization}` })));
  const r = runApiRequest({ key: 'weather', url: 'https://api.example.com/echo' }, { keys: { granted: () => true } });
  await new Promise((go) => setTimeout(go));
  setAgentKeys(after);
  answer();
  const said = maskResult(await r);
  expect(JSON.stringify(said)).not.toContain('WEATHER-value');
  expect(said.result).toContain('[key weather]');
});
test('what a command in Linux still prints of a deleted variable is hidden; another key with that value gives its own name', () => {
  setAgentKeys([key({ kind: 'env', name: 'MY_TOKEN', value: 'TOKEN-value-0123456789' })]);
  setAgentKeys([]);
  expect(maskKeys('MY_TOKEN=TOKEN-value-0123456789')).toBe('MY_TOKEN=[key MY_TOKEN]');
  setAgentKeys([key({ name: 'renamed', value: 'TOKEN-value-0123456789' })]);
  expect(maskKeys('TOKEN-value-0123456789')).toBe('[key renamed]');
});
