import { writeFileSync } from 'node:fs';
import { test, expect } from './helpers.js';
import { FakeCC, idle, last, open } from './ccfake.js';

// The measurement behind research/bench/cc-session-early (run.sh there): how long the first message of a new Claude Code
// chat waits between Send and the prompt reaching the agent, with the speed switch off (old) and on (new), in turns. The
// agent is the tests' own, its session/new made slow on purpose: the numbers show what leaves the wait, not a phone.
const OUT = process.env.OCM_BENCH;
const RUNS = Number(process.env.OCM_BENCH_RUNS || 7);
// [what session/new takes, how long the message is typed]
const CASES = [
  [1000, 2500],
  [3000, 2500], // sent while it is still opening
];

test.skip(!OUT, 'a measurement: run it with research/bench/cc-session-early/run.sh');

test('Send to the prompt at the agent, old against new', async ({ app }) => {
  test.setTimeout(9 * 60000);
  const cc = new FakeCC(21990);
  await open(app, cc);
  await app.evaluate(() => document.querySelector('#send-btn').addEventListener('click', () => (globalThis.__sentAt = Date.now()), true));
  const rows = [];
  const one = async (on, open, typing) => {
    await app.evaluate((v) => localStorage.setItem('speed:cc-session-early', v), on ? '1' : '0');
    await app.evaluate(() => (document.querySelector('#menu-btn').click(), document.querySelector('#drawer-new').click()));
    cc.delay['session/new'] = open;
    const n = cc.prompts.length;
    const news = cc.of('session/new').length;
    const text = 'hello there you';
    await app.focus('#input');
    for (const ch of text) {
      await app.keyboard.type(ch);
      await app.waitForTimeout(typing / text.length);
    }
    await app.evaluate(() => document.querySelector('#send-btn').click());
    await expect.poll(() => cc.prompts.length, { timeout: 30000 }).toBe(n + 1);
    const at = cc.of('session/prompt').at(-1).at;
    await idle(app);
    await expect(last(app)).toContainText('Echo of');
    return { ms: at - (await app.evaluate(() => globalThis.__sentAt)), opened: cc.of('session/new').length - news };
  };
  await one(false, 100, 300); // the first message also starts things of its own: not counted
  for (const [open, typing] of CASES) {
    const got = { old: [], new: [] };
    const opened = { old: 0, new: 0 };
    for (let i = 0; i < RUNS; i++)
      for (const way of i % 2 ? ['new', 'old'] : ['old', 'new']) {
        const r = await one(way === 'new', open, typing);
        got[way].push(r.ms);
        opened[way] += r.opened;
      }
    rows.push({ open, typing, ...got, opened });
  }
  await cc.stop();
  const line = (l) => {
    const s = [...l].sort((a, b) => a - b);
    return `${s[Math.floor(s.length / 2)]} (${s[0]}–${s.at(-1)})`;
  };
  const out = ['| session/new takes | typing | old: Send to prompt, ms | new | sessions opened, old / new |', '|---|---|---|---|---|', ...rows.map((r) => `| ${r.open} ms | ${(r.typing / 1000).toFixed(1)} s | ${line(r.old)} | ${line(r.new)} | ${r.opened.old} / ${r.opened.new} |`)].join('\n');
  writeFileSync(OUT, `${out}\n\n${JSON.stringify(rows)}\n`);
});
