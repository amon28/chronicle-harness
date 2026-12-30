import fs from 'node:fs';
import { test, send, MOCK } from './helpers.js';

// Not a check: it records the requests of one long agent chat for research/bench/cache-prefix (skipped without
// CACHE_RECORD=<folder>). Old way and new way alternate; the switch is speed:cache-prefix.
const dir = process.env.CACHE_RECORD;
const runs = Number(process.env.CACHE_RUNS) || 5;
test.use({ appSettings: { prefs: { tools: true, checkWork: false, maxSteps: 40 } } });
test.describe.configure({ mode: 'parallel' });

const reads = Array.from({ length: 25 }, (_, i) => ['read_file', { path: 'big.txt', start_line: 1 + i * 20, end_line: 60 + i * 20 }]);
const SAY = [`ONEBYONE ${JSON.stringify([['write_file', { path: 'big.txt', content: 'LINES 600' }]])}`, 'Thanks. One word, please.', `ONEBYONE ${JSON.stringify(reads)}`, 'And one word again.', 'Another one.', 'One more.', 'The last one.'];

for (let run = 1; run <= runs; run++)
  for (const way of ['old', 'new', 'think-old', 'think-new']) // think: a model whose reasoning comes as text and goes back with its steps
    test(`${way} ${run}`, async ({ app, request }) => {
      test.skip(!dir, 'only for the measurement');
      await app.evaluate((v) => localStorage.setItem('speed:cache-prefix', v), way.endsWith('new') ? '1' : '0');
      for (const text of SAY) await send(app, way.startsWith('think') && text.startsWith('ONE') ? `THINK ${text}` : text);
      const all = (await (await request.get(MOCK + '/__requests')).json()).filter((r) => r.messages);
      fs.mkdirSync(dir, { recursive: true });
      fs.writeFileSync(`${dir}/${way}-${run}.json`, JSON.stringify(all.map(({ model, tools, messages }) => ({ model, tools, messages }))));
    });
