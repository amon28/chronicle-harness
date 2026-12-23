import { beforeEach, describe, expect, it } from 'vitest';

const store = {};
globalThis.localStorage = { getItem: (k) => store[k] ?? null, setItem: (k, v) => (store[k] = String(v)), removeItem: (k) => delete store[k] };
const { claudeCost, isAnthropicHost, pricesAsOf } = await import('../../src/claudeprices.js');
const { chatSpend, clearUsage, modelPrice, recordUsage, sourceSpend, tokenValue, tokensOf, usageSummary } = await import('../../src/usage.js');
const { anthropicModel, usageOf } = await import('../../src/anthropic.js');
const { timelineOf } = await import('../../src/timeline.js');

// decision 612: Claude's prices, from Anthropic's price page
const P = { id: 'pvC', kind: 'anthropic', name: 'Claude', baseUrl: 'https://api.anthropic.com' };
const M = (id) => anthropicModel(P, { id });

describe("Claude's API prices", () => {
  beforeEach(() => clearUsage());
  it('by the API name, a dated one too; an unknown one has none', () => {
    expect(claudeCost('claude-opus-5-6')).toEqual({ text: { input: { price: 4, cache: { read: 0.2, write: 5, write1h: 8 } }, output: { price: 20 } }, asOf: '2026-12-23' });
    expect(claudeCost('claude-haiku-4-5-20251001').text.input.price).toBe(1);
    for (const id of ['claude-opus-9', 'claude-opus-5-6-fast', 'gpt-5', '', 'constructor']) expect(claudeCost(id)).toBeUndefined();
    expect(pricesAsOf('2026-12-23')).toMatch(/^prices as of .*2026/);
  });
  it('every row keeps to the page: a 5-minute write 1.25 times the input, an hour 2 times', () => {
    for (const id of ['claude-fable-5-2', 'claude-opus-5', 'claude-opus-4-1', 'claude-sonnet-5-6', 'claude-sonnet-4-6', 'claude-haiku-5-5', 'claude-haiku-4-5']) {
      const { price, cache } = claudeCost(id).text.input;
      expect(cache.write).toBeCloseTo(price * 1.25, 6);
      expect(cache.write1h).toBeCloseTo(price * 2, 6);
    }
  });
  it("only on Anthropic's own address", () => {
    expect(M('claude-opus-5-6').cost.asOf).toBe('2026-12-23');
    expect(M('claude-opus-9').cost).toBeUndefined();
    expect(modelPrice([M('claude-opus-9')], 'pvC:claude-opus-9').known).toBe(false);
    expect(anthropicModel({ ...P, baseUrl: 'https://gateway.example.test' }, { id: 'claude-opus-5-6' }).cost).toBeUndefined();
    expect(isAnthropicHost('https://api.anthropic.com.example.test')).toBe(false);
  });
  it('what is stored in the cache and read from it is counted at its own price', () => {
    const u = usageOf({ input_tokens: 1000, cache_read_input_tokens: 50000, cache_creation_input_tokens: 3000, cache_creation: { ephemeral_5m_input_tokens: 1000, ephemeral_1h_input_tokens: 2000 }, output_tokens: 500 });
    expect(tokensOf(u)).toEqual({ in: 54000, out: 500, cached: 50000, w5: 1000, w1: 2000 });
    const want = (1000 * 4 + 50000 * 0.2 + 1000 * 5 + 2000 * 8 + 500 * 20) / 1e6;
    recordUsage('pvC:claude-opus-5-6', u, 'chat', 'c1');
    const models = [M('claude-opus-5-6')];
    expect(usageSummary(models).totals.today).toMatchObject({ unpriced: false, in: 54000 });
    expect(usageSummary(models).totals.today.value).toBeCloseTo(want, 9);
    expect(usageSummary(models).models[0].value).toBeCloseTo(want, 9);
    expect(chatSpend(models)[0].value).toBeCloseTo(want, 9);
    expect(sourceSpend(models)[0].value).toBeCloseTo(want, 9);
    const step = timelineOf({ content: 'x', t: { at: 1, end: 2, model: 'pvC:claude-opus-5-6', ...tokensOf(u) } }, models);
    expect(step[0].cost).toBeCloseTo(want, 9);
  });
  it('Haiku 5.5: a request over 100,000 tokens at its long price, the others at the usual one', () => {
    const id = 'pvC:claude-haiku-5-5';
    recordUsage(id, usageOf({ input_tokens: 90000, output_tokens: 100 }), 'chat', 'c1');
    recordUsage(id, usageOf({ input_tokens: 20000, cache_read_input_tokens: 90000, output_tokens: 100 }), 'chat', 'c1');
    const want = (90000 * 0.1 + 100 * 0.5 + (20000 * 0.5 + 90000 * 0.05 + 100 * 2.5)) / 1e6;
    expect(usageSummary([M('claude-haiku-5-5')]).totals.month.value).toBeCloseTo(want, 9);
  });
  it('other providers are counted as before, and logs from before too', () => {
    expect(tokensOf({ prompt_tokens: 200000, completion_tokens: 5, prompt_tokens_details: { cached_tokens: 100 } })).toEqual({ in: 200000, out: 5, cached: 100 });
    expect(tokenValue({ input: { price: 2 }, output: { price: 10 } }, { in: 1500, out: 150 })).toBeCloseTo((3000 + 1500) / 1e6, 9);
  });
});
