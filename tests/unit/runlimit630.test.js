import { beforeEach, describe, expect, it } from 'vitest';

const store = {};
globalThis.localStorage = { getItem: (k) => store[k] ?? null, setItem: (k, v) => (store[k] = String(v)), removeItem: (k) => delete store[k] };
const { chatIdOf, chatTotals, clearUsage, passedLimit, recordUsage } = await import('../../src/usage.js');
const { wrapUpNote } = await import('../../src/context.js');

// decision 630: the most one reply may use
const models = [{ id: 'm', cost: { text: { input: { price: 2 }, output: { price: 10 } } } }];

describe('what a reply has used', () => {
  beforeEach(() => clearUsage());
  it("the chat's requests with its helpers', not another chat's, not the on-device model's", () => {
    recordUsage('m', { prompt_tokens: 1e6, completion_tokens: 1e5 }, 'chat', 'c1');
    recordUsage('m', { prompt_tokens: 1e6, completion_tokens: 0 }, 'chat', chatIdOf('c1-delegate'));
    recordUsage('m', { prompt_tokens: 5e6, completion_tokens: 0 }, 'chat', 'c2');
    recordUsage('local:x', { prompt_tokens: 5e6, completion_tokens: 0 }, 'chat', 'c1');
    const t = chatTotals(models, 'c1');
    expect(t.tokens).toBe(2.1e6);
    expect(t.value).toBeCloseTo(5, 9);
    expect(chatTotals(models, 'none')).toEqual({ tokens: 0, value: 0 });
  });
  it('a model without a known price still counts for the tokens', () => {
    recordUsage('odd', { prompt_tokens: 3e6, completion_tokens: 0 }, 'chat', 'c1');
    expect(chatTotals(models, 'c1')).toEqual({ tokens: 3e6, value: 0 });
  });
});

describe('passing the limit', () => {
  const from = { tokens: 1e6, value: 2 };
  it('counts from where the reply began; 0 is no limit', () => {
    expect(passedLimit(from, { tokens: 1.9e6, value: 2.4 }, { usd: 0.5, millions: 1 })).toBe('');
    expect(passedLimit(from, { tokens: 1.9e6, value: 2.5 }, { usd: 0.5, millions: 1 })).toBe('$0.50 (limit $0.50)');
    expect(passedLimit(from, { tokens: 2.2e6, value: 2.4 }, { usd: 0.5, millions: 1 })).toBe('1.2M tokens (limit 1M)');
    expect(passedLimit(from, { tokens: 9e9, value: 900 }, {})).toBe('');
  });
  it('small amounts are said exactly enough', () => {
    expect(passedLimit({ tokens: 0, value: 0 }, { tokens: 0, value: 0.0512 }, { usd: 0.05 })).toBe('$0.051 (limit $0.05)');
  });
  it('the last request says why it is the last', () => {
    expect(wrapUpNote(20, true, '$1.02 (limit $1.00)')).toMatch(/^\[Chronicle: this reply has used \$1\.02 \(limit \$1\.00\), the most the user set for one reply for this stretch of the goal – no more tools/);
    expect(wrapUpNote(20)).toMatch(/^\[Chronicle: you have used all 20 tool steps – no more tools/);
  });
});
