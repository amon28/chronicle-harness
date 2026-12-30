import { describe, expect, it } from 'vitest';
import { repeatGuard, runRalph } from '../../src/autonomy.js';
import { foldText, keptGuides } from '../../src/foldcontext.js';
import { modelCost } from '../../src/modelcaps.js';
import { runSubagent } from '../../src/subagent.js';
import { tokenValue, tokensOf } from '../../src/usage.js';

// what the review of 627–630 found
describe('after the oldest steps of a reply are folded', () => {
  const call = (name, args, result, status = 'done') => ({ name, arguments: JSON.stringify(args), result, status });
  const rounds = [
    { calls: [call('load_tools', { names: ['pc_shell'] }, 'How to use the PC.\n\n[surface=app ok=1]')] },
    { calls: [call('read_file', { path: 'a' }, 'text'), call('use_skill', { name: 'deploy' }, 'Step one, step two.')] },
    { calls: [call('use_skill', { name: 'later' }, 'Not folded.')] },
  ];
  it('guidance and skills loaded in them stay in force', () => {
    const t = foldText(2, 'RECORD', '', { guides: keptGuides(rounds, 2) });
    expect(t).toContain('RECORD\n\n## Still in force');
    expect(t).toContain('How to use the PC.');
    expect(t).toContain('Step one, step two.');
    expect(t).not.toMatch(/surface=|Not folded/);
    expect(foldText(2, 'RECORD')).not.toContain('Still in force');
  });
  it('an "already loaded" does not take the place of the guidance', () => {
    const t = keptGuides([rounds[0], { calls: [call('load_tools', { names: ['pc_shell'] }, 'Already loaded: pc_shell – call it now.')] }], 2);
    expect(t).toContain('How to use the PC.');
  });
  it('what does not fit is named', () => {
    const t = keptGuides(rounds, 2, 25);
    expect(t).toContain('Step one, step two.');
    expect(t).toMatch(/load_tools .*\n\(too long to keep here/);
  });
  it('a file read before may be read again', () => {
    const g = repeatGuard();
    for (let i = 0; i < 3; i++) g.record('read_file', '{"path":"a"}', 'same');
    expect(g.check('read_file', '{"path":"a"}')).toContain('Not run');
    g.forget();
    expect(g.check('read_file', '{"path":"a"}')).toBeNull();
  });
});

describe('the spending limit reaches the helpers', () => {
  it('a helper stops at the next step and says where it stands', async () => {
    let n = 0;
    const seen = [];
    const r = await runSubagent({
      task: 't',
      tools: [{ function: { name: 'read_file' } }],
      mode: 'read',
      overLimit: () => (n >= 2 ? '$2.00 (limit $1.00)' : ''),
      chat: async ({ messages, tools }) => {
        n++;
        seen.push(messages.at(-1).content);
        return tools ? { content: '', toolCalls: [{ id: 'c' + n, name: 'read_file', arguments: '{}' }] } : { content: 'half done' };
      },
      runTool: async () => ({ ok: true, result: 'x' }),
    });
    expect(r).toMatchObject({ text: 'half done', stoppedAtLimit: true });
    expect(n).toBe(3);
    expect(seen.at(-1)).toContain("the user's spending limit: $2.00 (limit $1.00)");
  });
  it('a Ralph loop starts no further helper', async () => {
    let n = 0;
    await runRalph({ task: 't', max_rounds: 5 }, { workspace: { files: {} }, delegate: async () => (n++, { text: 'x', steps: [] }), overLimit: () => (n >= 2 ? 'x' : '') });
    expect(n).toBe(2);
  });
});

describe('what storing in the cache costs', () => {
  const usage = { prompt_tokens: 100000, completion_tokens: 0, prompt_tokens_details: { cached_tokens: 0, cache_write_tokens: 100000 } };
  const p = (m) => modelCost(m).text;
  it('the price that is listed, or what Anthropic asks', () => {
    expect(tokenValue(p({ id: 'anthropic/x', pricing: { prompt: '0.000005', completion: '0.000025', input_cache_write: '0.00000625' } }), tokensOf(usage))).toBeCloseTo(0.625, 6);
    expect(tokenValue(p({ id: 'anthropic/x', pricing: { prompt: '0.000005', completion: '0.000025' } }), tokensOf(usage))).toBeCloseTo(0.625, 6);
    expect(tokenValue(p({ id: 'anthropic/x', pricing: { prompt: '0.000005', completion: '0.000025' } }), tokensOf({ ...usage, cache_creation_1h_tokens: 100000 }))).toBeCloseTo(1, 6);
  });
  it('other models as before', () => {
    expect(p({ id: 'x/y', pricing: { prompt: '0.000001', completion: '0' } }).input).toEqual({ price: 1 });
  });
});
