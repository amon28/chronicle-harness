// What Claude costs on Anthropic's own API (decision 612): its model list has no prices, so a Claude endpoint's usage
// said "price unknown". Read from Anthropic's price page on the date below – never from memory; a model that is not in
// the table stays "price unknown". To bring it up to date: read the page again, change the rows AND the date.
//   https://platform.claude.com/docs/en/about-claude/pricing (Model pricing; standard, global, not batch or fast mode)
export const CLAUDE_PRICES_AT = '2026-12-23';

// model: [input, 5-minute cache write, 1-hour cache write, cache read, output], US dollars per million tokens
const ROWS = {
  'claude-fable-5-2': [8, 10, 16, 0.2, 40],
  'claude-mythos-5-2': [8, 10, 16, 0.2, 40],
  'claude-fable-5-1': [10, 12.5, 20, 0.25, 50],
  'claude-mythos-5-1': [10, 12.5, 20, 0.25, 50],
  'claude-fable-5': [10, 12.5, 20, 1, 50],
  'claude-mythos-5': [10, 12.5, 20, 1, 50],
  'claude-opus-5-6': [4, 5, 8, 0.2, 20],
  'claude-opus-5-5': [4, 5, 8, 0.2, 20],
  'claude-opus-5': [5, 6.25, 10, 0.5, 25],
  'claude-opus-4-8': [5, 6.25, 10, 0.5, 25],
  'claude-opus-4-7': [5, 6.25, 10, 0.5, 25],
  'claude-opus-4-6': [5, 6.25, 10, 0.5, 25],
  'claude-opus-4-5': [5, 6.25, 10, 0.5, 25],
  'claude-opus-4-1': [15, 18.75, 30, 1.5, 75],
  'claude-opus-4': [15, 18.75, 30, 1.5, 75],
  'claude-sonnet-5-6': [2, 2.5, 4, 0.1, 10],
  'claude-sonnet-5-5': [2, 2.5, 4, 0.1, 10],
  'claude-sonnet-5': [2, 2.5, 4, 0.2, 10],
  'claude-sonnet-4-6': [3, 3.75, 6, 0.3, 15],
  'claude-sonnet-4-5': [3, 3.75, 6, 0.3, 15],
  'claude-sonnet-4': [3, 3.75, 6, 0.3, 15],
  'claude-haiku-5-5': [0.1, 0.125, 0.2, 0.01, 0.5],
  'claude-haiku-4-5': [1, 1.25, 2, 0.1, 5],
};
// a request whose whole prompt (cached parts too) is over this many tokens pays other prices
export const LONG_PROMPT = 100000;
const LONG = { 'claude-haiku-5-5': [0.5, 0.625, 1, 0.05, 2.5] };

const shape = ([input, write, write1h, read, output]) => ({ input: { price: input, cache: { read, write, write1h } }, output: { price: output } });

/** A Claude model's prices in the app's cost shape, by its API name (a dated one too), or undefined: not known. */
export function claudeCost(apiModel) {
  const id = String(apiModel || '').toLowerCase().replace(/-(\d{8}|latest)$/, '');
  if (!Object.hasOwn(ROWS, id)) return undefined;
  return { text: { ...shape(ROWS[id]), ...(LONG[id] ? { long: shape(LONG[id]) } : {}) }, asOf: CLAUDE_PRICES_AT };
}
/** Only Anthropic's own address bills by its price page; a gateway in between has prices of its own. */
export function isAnthropicHost(url) {
  try {
    return /(^|\.)anthropic\.com$/i.test(new URL(String(url || '')).hostname);
  } catch {
    return false;
  }
}
/** "prices as of 23 Dec 2026" */
export const pricesAsOf = (day = CLAUDE_PRICES_AT) => `prices as of ${new Date(day + 'T12:00:00Z').toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' })}`;
